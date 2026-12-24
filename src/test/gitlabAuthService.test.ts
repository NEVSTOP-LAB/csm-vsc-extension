import * as assert from 'assert';
import { createServer, RequestListener } from 'http';
import { GitLabAuthService } from '../modules/gitlabAuthService';
import { createLocalGitLabLookup, GitLabTarget, GitLabVerification, normalizeGitLabLocalUrl, verifyGitLabIdentity } from '../modules/gitlabIdentity';
import { createAccountProviders } from '../modules/accountManager';

const publicTarget = { kind: 'public' } as const;
const account = { id: 21, username: 'test-user' };
const testToken = 'test-only-token';

function localTarget(baseUrl: string): GitLabTarget {
	return { kind: 'local-http', baseUrl, confirmed: true };
}

function memorySecrets() {
	const values = new Map<string, string>([['anotherProvider', 'other-session']]);
	return {
		values,
		async get(key: string) { return values.get(key); },
		async store(key: string, value: string) { values.set(key, value); },
		async delete(key: string) { values.delete(key); },
	};
}

async function withServer(handler: RequestListener, testServer: (baseUrl: string) => Promise<void>): Promise<void> {
	const server = createServer(handler);
	try {
		await new Promise<void>((resolve, reject) => {
			server.once('error', reject);
			server.listen(0, '127.0.0.1', resolve);
		});
		const address = server.address();
		assert.ok(address && typeof address !== 'string');
		await testServer(`http://127.0.0.1:${address.port}`);
	} finally {
		await new Promise<void>((resolve) => server.close(() => resolve()));
	}
}

suite('GitLab identity transport', () => {
	test('preserves the instance base path and rejects non-local protocol, credentials and explicit public IPs', () => {
		assert.strictEqual(normalizeGitLabLocalUrl('http://gitlab.local:34387/gitlab/'), 'http://gitlab.local:34387/gitlab');
		assert.strictEqual(normalizeGitLabLocalUrl('http://[fd00::12]:34387/gitlab/'), 'http://[fd00::12]:34387/gitlab');
		for (const url of ['https://gitlab.local', 'http://8.8.8.8', 'http://[2001:4860::1]',
			'http://user:pass@gitlab.local', 'http://gitlab.local/?q=1', 'http://gitlab.local/#',
			'http://gitlab.local\\gitlab', 'http://gitlab.local/?']) {
			assert.strictEqual(normalizeGitLabLocalUrl(url), undefined, url);
		}
	});

	test('returns the checked DNS results to the socket and refuses mixed or public answers', async () => {
		const local = [{ address: '192.168.10.8', family: 4 }, { address: 'fd00::1', family: 6 }];
		for (const results of [local, [...local, { address: '8.8.8.8', family: 4 }], [{ address: '8.8.8.8', family: 4 }]]) {
			const lookup = createLocalGitLabLookup(async () => results);
			const { error, addresses } = await new Promise<{ error: NodeJS.ErrnoException | null; addresses: unknown }>((resolve) => {
				lookup('gitlab.local', { all: true }, (error, addresses) => resolve({ error, addresses }));
			});
			if (results === local) {
				assert.strictEqual(error, null);
				assert.deepStrictEqual(addresses, local);
			} else {
				assert.ok(error);
			}
		}
	});

	test('verifies a PAT on local HTTP using the instance path and header, without returning other profile fields', async () => {
		await withServer((req, res) => {
			if (req.url !== '/gitlab/api/v4/user' || req.headers['private-token'] !== testToken) {
				res.writeHead(401).end();
				return;
			}
			res.writeHead(200).end(JSON.stringify({ ...account, email: 'ignored@example.test' }));
		}, async (baseUrl) => {
			const localHostUrl = baseUrl.replace('127.0.0.1', 'localhost');
			const result = await verifyGitLabIdentity(localTarget(`${localHostUrl}/gitlab`), testToken);
			assert.deepStrictEqual(result, { identity: account });
		});
	});

	test('refuses redirects and does not issue a second request', async () => {
		const paths: (string | undefined)[] = [];
		await withServer((req, res) => {
			paths.push(req.url);
			if (req.url === '/api/v4/user') {
				res.writeHead(302, { Location: '/different' }).end();
			} else {
				res.writeHead(200).end(JSON.stringify(account));
			}
		}, async (baseUrl) => {
			assert.deepStrictEqual(await verifyGitLabIdentity(localTarget(baseUrl), testToken), { failure: 'redirect' });
			assert.deepStrictEqual(paths, ['/api/v4/user']);
		});
	});

	test('distinguishes rejection, policy and an invalid identity payload', async () => {
		const replies = [401, 403, 200];
		await withServer((_req, res) => {
			res.writeHead(replies.shift() ?? 500).end('{"username":"missing-id"}');
		}, async (url) => {
			const target = localTarget(url);
			for (const failure of ['token', 'permissions', 'response']) {
				assert.deepStrictEqual(await verifyGitLabIdentity(target, testToken), { failure });
			}
		});
	});
});

suite('GitLab session and account management', () => {
	test('a stored HTTP session without explicit confirmation does not trigger a request', async () => {
		const secrets = memorySecrets();
		let requests = 0;
		const auth = new GitLabAuthService(secrets, undefined, async () => {
			requests++;
			return { identity: account };
		});
		await auth.save(localTarget('http://gitlab.local:34387'), account, testToken);
		const sessionKey = [...secrets.values.keys()].find((key) => key !== 'anotherProvider');
		assert.ok(sessionKey);
		await secrets.store(sessionKey, JSON.stringify({
			identity: account, token: testToken, target: { kind: 'local-http', baseUrl: 'http://gitlab.local:34387' },
		}));
		await auth.restore();
		assert.strictEqual(auth.status.phase, 'storageError');
		assert.strictEqual(requests, 0);
	});

	test('restores a saved session, retaining the account on temporary failure but requiring login after rejection', async () => {
		const secrets = memorySecrets();
		let result: GitLabVerification = { identity: account };
		const auth = new GitLabAuthService(secrets, undefined, async () => result);
		assert.ok(await auth.save(localTarget('http://gitlab.local:34387'), account, testToken));
		const restarted = new GitLabAuthService(secrets, undefined, async (target, token) => {
			assert.deepStrictEqual(target, localTarget('http://gitlab.local:34387'));
			assert.strictEqual(token, testToken);
			return result;
		});
		await restarted.restore();
		assert.strictEqual(restarted.status.phase, 'signedIn');
		result = { failure: 'network' };
		await restarted.restore();
		assert.strictEqual(restarted.status.phase, 'unverified');
		result = { failure: 'token' };
		await restarted.restore();
		assert.strictEqual(restarted.status.phase, 'needsLogin');
		assert.strictEqual(secrets.values.size, 2);
	});

	test('a late restore result cannot restore a signed-out session or delete other provider data', async () => {
		const secrets = memorySecrets();
		let verified!: (result: GitLabVerification) => void;
		let started!: () => void;
		const ready = new Promise<void>((resolve) => { started = resolve; });
		const auth = new GitLabAuthService(secrets, undefined, () => new Promise<GitLabVerification>((resolve) => {
			verified = resolve;
			started();
		}));
		await auth.save(publicTarget, account, testToken);
		const restoring = auth.restore();
		await ready;
		assert.strictEqual(auth.status.phase, 'checking');
		await auth.signOut();
		verified({ identity: account });
		await restoring;
		assert.strictEqual(auth.status.phase, 'signedOut');
		assert.deepStrictEqual([...secrets.values], [['anotherProvider', 'other-session']]);
	});

	test('a failed store when replacing an instance leaves the previous session intact', async () => {
		const secrets = memorySecrets();
		let fail = false;
		const auth = new GitLabAuthService({
			...secrets,
			async store(key, value) {
				if (fail) {
					throw new Error('test store rejected write');
				}
				await secrets.store(key, value);
			},
		});
		await auth.save(publicTarget, account, testToken);
		fail = true;
		assert.strictEqual(await auth.save(localTarget('http://gitlab.local'), { id: 22, username: 'other' }, 'replacement'), false);
		const oldStatus = auth.status;
		assert.ok('account' in oldStatus);
		assert.deepStrictEqual(oldStatus.account, { target: publicTarget, identity: account });
		assert.ok([...secrets.values.values()].some((value) => value.includes(testToken) && !value.includes('replacement')));
	});

	test('four account combinations stay independent and each sign-out only affects its own platform', async () => {
		const secrets = memorySecrets();
		const auth = new GitLabAuthService(secrets);
		let githubLabel: string | undefined;
		const [github, gitlab] = createAccountProviders({
			async getGitHubAccountLabel() { return githubLabel; },
			async loginCommand() { githubLabel = 'github-user'; },
			async logoutCommand() { githubLabel = undefined; },
		}, auth);
		const assertCombination = async (githubSignedIn: boolean, gitlabSignedIn: boolean) => {
			const [githubState, gitlabState] = await Promise.all([github.read(), gitlab.read()]);
			assert.strictEqual(githubState.enterDirectly, githubSignedIn ? undefined : true);
			assert.strictEqual(gitlabState.detail?.includes('@test-user') ?? false, gitlabSignedIn);
		};
		await assertCombination(false, false);
		await auth.save(publicTarget, account, testToken);
		await assertCombination(false, true);
		await (await github.read()).actions[0].run();
		await assertCombination(true, true);
		await (await github.read()).actions[0].run();
		await assertCombination(false, true);
		await (await github.read()).actions[0].run();
		const logoutGitLab = (await gitlab.read()).actions.find((action) => action.detail);
		assert.ok(logoutGitLab);
		await logoutGitLab.run();
		await assertCombination(true, false);
		assert.strictEqual(secrets.values.get('anotherProvider'), 'other-session');
	});
});
