import type { SecretStorage } from 'vscode';
import { getLogger, Logger } from './logger';
import { gitLabBaseUrl, GitLabFailure, GitLabIdentity, GitLabTarget, isGitLabIdentity, isGitLabToken, normalizeGitLabLocalUrl, verifyGitLabIdentity } from './gitlabIdentity';

const SESSION_KEY = 'csmModules.auth.gitlab';

export interface GitLabAccount {
	target: GitLabTarget;
	identity: GitLabIdentity;
}

export interface GitLabSession extends GitLabAccount {
	token: string;
}

export type GitLabStatus =
	| { phase: 'signedOut' | 'storageError' }
	| { phase: 'checking' | 'signedIn' | 'needsLogin' | 'unverified'; account: GitLabAccount; failure?: GitLabFailure };

function isTarget(value: unknown): value is GitLabTarget {
	if (typeof value !== 'object' || value === null || !('kind' in value)) {
		return false;
	}
	return value.kind === 'public' || (value.kind === 'local-http'
		&& 'confirmed' in value && value.confirmed === true && 'baseUrl' in value && typeof value.baseUrl === 'string'
		&& normalizeGitLabLocalUrl(value.baseUrl) === value.baseUrl);
}

function readStoredSession(raw: string): GitLabSession | undefined {
	try {
		const value: unknown = JSON.parse(raw);
		if (typeof value === 'object' && value !== null && 'token' in value && 'target' in value && 'identity' in value
			&& isGitLabToken(value.token) && isTarget(value.target) && isGitLabIdentity(value.identity)) {
			return { token: value.token, target: value.target, identity: value.identity };
		}
	} catch {
		// 无效记录由会话恢复处理，不暴露存储内容。
	}
	return undefined;
}

export function getGitLabScopeKey(account: GitLabAccount): string {
	return `gitlab:${gitLabBaseUrl(account.target)}:${account.identity.id}`;
}

export class GitLabAuthService {
	private state: GitLabStatus = { phase: 'signedOut' };
	private revision = 0;
	private readonly listeners = new Set<(status: GitLabStatus) => void>();

	constructor(
		private readonly secrets: Pick<SecretStorage, 'get' | 'store' | 'delete'>,
		private readonly logger: Logger = getLogger(),
		private readonly verify = verifyGitLabIdentity,
	) { }

	public get status(): GitLabStatus {
		return this.state;
	}

	public onDidChangeStatus(listener: (status: GitLabStatus) => void): { dispose(): void } {
		this.listeners.add(listener);
		return {
			dispose: () => {
				this.listeners.delete(listener);
			},
		};
	}

	private setState(nextState: GitLabStatus): void {
		this.state = nextState;
		for (const listener of [...this.listeners]) {
			try {
				listener(nextState);
			} catch (error) {
				this.logger.warn(`GitLab status listener failed: ${error instanceof Error ? error.message : String(error)}`);
			}
		}
	}

	public async getActiveSession(): Promise<GitLabSession | undefined> {
		if (this.state.phase === 'signedOut' || this.state.phase === 'storageError' || this.state.phase === 'needsLogin') {
			return undefined;
		}
		try {
			const raw = await this.secrets.get(SESSION_KEY);
			if (raw === undefined) {
				return undefined;
			}
			return readStoredSession(raw);
		} catch {
			this.logger.warn('GitLab session could not be read from SecretStorage.');
			return undefined;
		}
	}

	public markTokenRejected(target: GitLabTarget, userId: number): void {
		if (!('account' in this.state)) {
			return;
		}
		if (gitLabBaseUrl(this.state.account.target) !== gitLabBaseUrl(target) || this.state.account.identity.id !== userId) {
			return;
		}
		this.revision++;
		this.setState({ phase: 'needsLogin', account: this.state.account, failure: 'token' });
	}

	public async restore(): Promise<void> {
		const revision = ++this.revision;
		let raw: string | undefined;
		try {
			raw = await this.secrets.get(SESSION_KEY);
		} catch {
			this.logger.warn('GitLab session could not be read from SecretStorage.');
			if (revision === this.revision) {
				this.setState({ phase: 'storageError' });
			}
			return;
		}
		if (revision !== this.revision) {
			return;
		}
		if (raw === undefined) {
			this.setState({ phase: 'signedOut' });
			return;
		}
		const session = readStoredSession(raw);
		if (!session) {
			this.logger.warn('GitLab session data in SecretStorage is invalid.');
			this.setState({ phase: 'storageError' });
			return;
		}
		const { target, identity } = session;
		const account = { target, identity };
		this.setState({ phase: 'checking', account });
		const result = await this.verify(target, session.token).catch(() => {
			this.logger.warn('GitLab session verification could not complete.');
			return { failure: 'network' } as const;
		});
		if (revision !== this.revision) {
			return;
		}
		if ('identity' in result) {
			if (result.identity.id === identity.id) {
				this.setState({ phase: 'signedIn', account: { target, identity: result.identity } });
			} else {
				this.logger.warn('GitLab session verification returned a different account.');
				this.setState({ phase: 'needsLogin', account });
			}
		} else {
			this.logger.warn(`GitLab session verification failed: ${result.failure}.`);
			this.setState({ phase: result.failure === 'token' ? 'needsLogin' : 'unverified', account, failure: result.failure });
		}
	}

	public async save(target: GitLabTarget, identity: GitLabIdentity, token: string): Promise<boolean> {
		try {
			await this.secrets.store(SESSION_KEY, JSON.stringify({ target, identity, token }));
		} catch {
			this.logger.error('GitLab session could not be saved to SecretStorage.');
			return false;
		}
		this.revision++;
		this.setState({ phase: 'signedIn', account: { target, identity } });
		return true;
	}

	public async signOut(): Promise<boolean> {
		try {
			await this.secrets.delete(SESSION_KEY);
		} catch {
			this.logger.error('GitLab session could not be deleted from SecretStorage.');
			return false;
		}
		this.revision++;
		this.setState({ phase: 'signedOut' });
		return true;
	}
}
