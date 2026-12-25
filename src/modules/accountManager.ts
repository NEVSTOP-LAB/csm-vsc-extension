import * as vscode from 'vscode';
import { t } from '../i18n';
import { COMMAND_IDS } from './constants';
import { GitLabAuthService } from './gitlabAuthService';
import { gitLabBaseUrl } from './gitlabIdentity';
import { revalidateGitLab, signInToGitLab } from './gitlabLogin';
import { getLogger } from './logger';

type AccountAction = vscode.QuickPickItem & { run(): Promise<void> };
interface AccountView {
	description: string;
	detail?: string;
	enterDirectly?: boolean;
	actions: AccountAction[];
}
export interface AccountProvider {
	id: string;
	label: string;
	read(): AccountView | Promise<AccountView>;
}

interface GitHubAccountCommands {
	getGitHubAccountLabel(): Promise<string | undefined>;
	loginCommand(): Promise<void>;
	logoutCommand(): Promise<void>;
}

async function showAccountManager(providers: readonly AccountProvider[]): Promise<void> {
	const items = await Promise.all(providers.map(async ({ id, label, read }) => ({
		id,
		label,
		...await read(),
	})));
	const picked = await vscode.window.showQuickPick(items, { title: t('manageAccounts') });
	if (!picked) {
		return;
	}
	if (picked.enterDirectly && picked.actions.length === 1) {
		await picked.actions[0].run();
	} else {
		const action = await vscode.window.showQuickPick(picked.actions, { title: picked.label });
		await action?.run();
	}
}

function gitLabProvider(auth: GitLabAuthService): AccountProvider {
	const login = { label: t('gitlabEnterToken'), run: () => signInToGitLab(auth) };
	const revalidate = { label: t('gitlabRevalidate'), run: () => revalidateGitLab(auth) };
	const logout = {
		label: t('gitlabSignOut'),
		detail: t('gitlabSignOutDetail'),
		async run() {
			if (await auth.signOut()) {
				void vscode.window.showInformationMessage(t('gitlabSignedOut'));
			} else {
				void vscode.window.showErrorMessage(t('gitlabStorageError'));
			}
		},
	};
	return {
		id: 'gitlab',
		label: t('accountGitLab'),
		read() {
			const status = auth.status;
			if (!('account' in status)) {
				return status.phase === 'storageError'
					? { description: t('gitlabStorageError'), actions: [login, revalidate, logout] }
					: { description: t('accountSignedOut'), enterDirectly: true, actions: [login] };
			}
			const { target, identity } = status.account;
			const account = `@${identity.username}`;
			const description = t(({
				checking: 'gitlabChecking',
				signedIn: 'signedInAsTitle',
				needsLogin: 'gitlabNeedsLogin',
				unverified: 'gitlabUnverified',
			} as const)[status.phase], { account });
			return {
				description,
				detail: t(target.kind === 'local-http' ? 'gitlabLocalAccountDetail' : 'gitlabAccountDetail', {
					account, address: gitLabBaseUrl(target),
				}),
				actions: [revalidate, { label: t('gitlabReplace'), run: login.run }, logout],
			};
		},
	};
}

export function createAccountProviders(github: GitHubAccountCommands, gitlab: GitLabAuthService): AccountProvider[] {
	return [{
		id: 'github',
		label: t('accountGitHub'),
		async read() {
			const account = await github.getGitHubAccountLabel();
			return account
				? { description: t('signedInAsTitle', { account }), actions: [{ label: t('gitHubAccountSignOut'), run: () => github.logoutCommand() }] }
				: { description: t('accountSignedOut'), enterDirectly: true, actions: [{ label: t('gitHubAccountSignIn'), run: () => github.loginCommand() }] };
		},
	}, gitLabProvider(gitlab)];
}

export function registerAccountManagement(
	context: vscode.ExtensionContext,
	github: GitHubAccountCommands,
	gitlab: GitLabAuthService = new GitLabAuthService(context.secrets),
): void {
	const providers = createAccountProviders(github, gitlab);
	let running = false;
	context.subscriptions.push(vscode.commands.registerCommand(COMMAND_IDS.manageAccounts, async () => {
		if (running) {
			return;
		}
		running = true;
		try {
			await showAccountManager(providers);
		} catch {
			getLogger().error('Module account management failed.');
			void vscode.window.showErrorMessage(t('accountsOperationFailed'));
		} finally {
			running = false;
		}
	}));
	void gitlab.restore();
}
