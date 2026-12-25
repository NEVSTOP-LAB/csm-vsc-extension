import * as vscode from 'vscode';
import { t } from '../i18n';
import { GitLabAuthService } from './gitlabAuthService';
import { GITLAB_PUBLIC_URL, GitLabFailure, GitLabIdentity, GitLabTarget, gitLabBaseUrl, isGitLabToken, normalizeGitLabLocalUrl, verifyGitLabIdentity } from './gitlabIdentity';
import { getLogger } from './logger';

const back = Symbol('back');

type InputResult<T> = { value: T } | { error: string };
interface InputOptions<T> {
	title: string;
	prompt: string;
	value?: string;
	password?: boolean;
	manageToken?: boolean;
	validate(value: string, cancellation: vscode.CancellationToken): InputResult<T> | Promise<InputResult<T>>;
}

function failureMessage(failure: GitLabFailure): string {
	switch (failure) {
		case 'token': return t('gitlabBadToken');
		case 'permissions': return t('gitlabPermissions');
		case 'localOnly': return t('gitlabLocalOnly');
		case 'redirect': return t('gitlabRedirect');
		case 'response': return t('gitlabInvalidResponse');
		case 'network': return t('gitlabNetwork');
	}
}

function showInput<T>(options: InputOptions<T>): Promise<T | typeof back | undefined> {
	const input = vscode.window.createInputBox();
	const cancellation = new vscode.CancellationTokenSource();
	const manage = { iconPath: new vscode.ThemeIcon('link-external'), tooltip: t('gitlabManageToken') };
	input.title = options.title;
	input.prompt = options.prompt;
	input.value = options.value ?? '';
	input.password = options.password ?? false;
	input.ignoreFocusOut = true;
	input.buttons = options.manageToken ? [vscode.QuickInputButtons.Back, manage] : [vscode.QuickInputButtons.Back];
	return new Promise((resolve) => {
		let finished = false;
		function finish(result?: T | typeof back): void {
			if (finished) {
				return;
			}
			finished = true;
			cancellation.cancel();
			cancellation.dispose();
			for (const listener of listeners) {
				listener.dispose();
			}
			input.dispose();
			resolve(result);
		}
		const listeners = [
			input.onDidHide(() => finish()),
			input.onDidChangeValue(() => { input.validationMessage = undefined; }),
			input.onDidTriggerButton((button) => {
				if (button === vscode.QuickInputButtons.Back) {
					finish(back);
				} else if (button === manage) {
					void vscode.env.openExternal(vscode.Uri.parse(`${GITLAB_PUBLIC_URL}/-/user_settings/personal_access_tokens`))
						.then((opened) => {
							if (!opened && !finished) {
								input.validationMessage = t('gitlabOpenTokenFailed');
							}
						}, () => {
							if (!finished) {
								input.validationMessage = t('gitlabOpenTokenFailed');
							}
						});
				}
			}),
			input.onDidAccept(async () => {
				if (input.busy || finished) {
					return;
				}
				input.busy = true;
				input.enabled = false;
				try {
					const result = await options.validate(input.value.trim(), cancellation.token);
					if (!finished) {
						if ('value' in result) {
							finish(result.value);
						} else {
							input.validationMessage = result.error;
						}
					}
				} catch {
					getLogger().error('GitLab login input could not be validated.');
					if (!finished) {
						input.validationMessage = t('gitlabNetwork');
					}
				} finally {
					if (!finished) {
						input.enabled = true;
						input.busy = false;
					}
				}
			}),
		];
		input.show();
	});
}

async function pickLocalInstance(initialValue: string): Promise<GitLabTarget | typeof back | undefined> {
	let value = initialValue;
	for (;;) {
		const address = await showInput({
			title: t('gitlabLocalInstance'),
			prompt: t('gitlabLocalAddressPrompt'),
			value,
			validate(input) {
				const baseUrl = normalizeGitLabLocalUrl(input);
				return baseUrl ? { value: baseUrl } : { error: t('gitlabLocalAddressInvalid') };
			},
		});
		if (typeof address !== 'string') {
			return address;
		}
		value = address;
		const goBack = t('gitlabBack');
		const proceed = t('gitlabConfirmHttp');
		const choice = await vscode.window.showWarningMessage(t('gitlabHttpRisk', { address }), {
			modal: true,
			detail: t('gitlabHttpRiskDetails'),
		}, goBack, proceed);
		if (choice === proceed) {
			return { kind: 'local-http', baseUrl: address, confirmed: true };
		}
		if (choice !== goBack) {
			return undefined;
		}
	}
}

export async function signInToGitLab(auth: GitLabAuthService): Promise<void> {
	const status = auth.status;
	const previousTarget = 'account' in status ? status.account.target : undefined;
	for (;;) {
		const instance = await vscode.window.showQuickPick([
			{ label: t('gitlabPublicInstance'), targetKind: 'public' },
			{ label: t('gitlabLocalInstance'), targetKind: 'local-http' },
		] as const, { title: t('gitlabChooseInstance') });
		if (!instance) {
			return;
		}
		const target = instance.targetKind === 'public' ? { kind: 'public' } as const
			: await pickLocalInstance(previousTarget?.kind === 'local-http' ? previousTarget.baseUrl : '');
		if (target === back) {
			continue;
		}
		if (!target) {
			return;
		}
		const result = await showInput<{ token: string; identity: GitLabIdentity }>({
			title: t('gitlabEnterToken'),
			prompt: t(target.kind === 'public' ? 'gitlabTokenPrompt' : 'gitlabLocalTokenPrompt', { address: gitLabBaseUrl(target) }),
			password: true,
			manageToken: target.kind === 'public',
			async validate(token, cancellation) {
				if (!isGitLabToken(token)) {
					return { error: t('gitlabBadToken') };
				}
				const verified = await verifyGitLabIdentity(target, token, cancellation);
				return 'identity' in verified ? { value: { token, identity: verified.identity } } : { error: failureMessage(verified.failure) };
			},
		});
		if (result === back) {
			continue;
		}
		if (result) {
			if (await auth.save(target, result.identity, result.token)) {
				void vscode.window.showInformationMessage(t('gitlabSignedIn', { account: result.identity.username }));
			} else {
				void vscode.window.showErrorMessage(t('gitlabStorageError'));
			}
		}
		return;
	}
}

export async function revalidateGitLab(auth: GitLabAuthService): Promise<void> {
	await vscode.window.withProgress({
		location: vscode.ProgressLocation.Notification,
		title: t('gitlabChecking'),
	}, () => auth.restore());
	const status = auth.status;
	if (status.phase === 'signedIn' && 'account' in status) {
		void vscode.window.showInformationMessage(t('gitlabSignedIn', { account: status.account.identity.username }));
	} else if ('account' in status && status.failure) {
		void vscode.window.showWarningMessage(failureMessage(status.failure));
	} else if (status.phase === 'storageError') {
		void vscode.window.showErrorMessage(t('gitlabStorageError'));
	} else if (status.phase === 'needsLogin') {
		void vscode.window.showWarningMessage(t('gitlabNeedsLogin'));
	} else if (status.phase === 'signedOut') {
		void vscode.window.showWarningMessage(t('accountSignedOut'));
	}
}
