import { promises as dns } from 'dns';
import { IncomingHttpHeaders, request as httpRequest } from 'http';
import { request as httpsRequest } from 'https';
import type { RequestOptions } from 'https';
import { isIP, LookupFunction } from 'net';
import type { CancellationToken } from 'vscode';

export const GITLAB_PUBLIC_URL = 'https://gitlab.com';
const PRIVATE_DESTINATION_ERROR = 'CSM_GITLAB_LOCAL_ONLY';
const DEFAULT_MAX_RESPONSE_BYTES = 128 * 1024;
const DEFAULT_TIMEOUT_MS = 10_000;

export type GitLabTarget = { kind: 'public' } | { kind: 'local-http'; baseUrl: string; confirmed: true };
export interface GitLabIdentity { id: number; username: string }
export type GitLabFailure = 'token' | 'permissions' | 'localOnly' | 'redirect' | 'response' | 'network';
export type GitLabApiFailure = GitLabFailure | 'notFound';
export type GitLabVerification = { identity: GitLabIdentity } | { failure: GitLabFailure };
export type GitLabApiResponse =
	| { ok: true; body: Buffer; headers: IncomingHttpHeaders }
	| { ok: false; failure: GitLabApiFailure };

export interface GitLabRequestOptions {
	method?: 'GET' | 'POST' | 'PUT';
	accept?: string;
	jsonBody?: unknown;
	maxBytes?: number;
	timeoutMs?: number;
	cancellation?: CancellationToken;
}

export function gitLabBaseUrl(target: GitLabTarget): string {
	return target.kind === 'public' ? GITLAB_PUBLIC_URL : target.baseUrl;
}

function isLocalAddress(address: string): boolean {
	if (isIP(address) === 4) {
		const [a, b] = address.split('.').map(Number);
		return a === 10 || a === 127 || (a === 169 && b === 254)
			|| (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
	}
	return isIP(address) === 6 && (address === '::1' || /^(?:f[cd][0-9a-f]{2}|fe[89ab][0-9a-f]):/i.test(address));
}

function unbracket(hostname: string): string {
	return hostname.startsWith('[') ? hostname.slice(1, -1) : hostname;
}

export function normalizeGitLabLocalUrl(input: string): string | undefined {
	const value = input.trim();
	if (!/^http:\/\/[^/@?#\s]+(?:\/|$)/i.test(value) || /[\\?#\s\p{Cc}]/u.test(value)) {
		return undefined;
	}
	try {
		const url = new URL(value);
		const hostname = unbracket(url.hostname);
		if (url.protocol === 'http:' && url.hostname && !url.username && !url.password
			&& (isIP(hostname) === 0 || isLocalAddress(hostname))) {
			return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
		}
	} catch {
		// 无效地址由调用方提示用户。
	}
	return undefined;
}

export function isGitLabToken(value: unknown): value is string {
	return typeof value === 'string' && /^[!-~]{1,4096}$/.test(value);
}

export function isGitLabIdentity(value: unknown): value is GitLabIdentity {
	if (typeof value !== 'object' || value === null || !('id' in value) || !('username' in value)) {
		return false;
	}
	return typeof value.id === 'number' && Number.isSafeInteger(value.id) && value.id > 0
		&& typeof value.username === 'string' && /^[A-Za-z0-9_.-]{1,255}$/.test(value.username);
}

export function createLocalGitLabLookup(resolve = (host: string) => dns.lookup(host, { all: true })): LookupFunction {
	return (hostname, options, callback) => {
		void resolve(hostname).then((addresses) => {
			const [first] = addresses;
			if (!first || !addresses.every(({ address }) => isLocalAddress(address))) {
				callback(Object.assign(new Error('GitLab destination is not local'), { code: PRIVATE_DESTINATION_ERROR }), '');
			} else if (options.all) {
				callback(null, addresses);
			} else {
				callback(null, first.address, first.family);
			}
		}, (error: NodeJS.ErrnoException) => callback(error, ''));
	};
}

const lookupLocal = createLocalGitLabLookup();

export async function requestGitLabApi(
	target: GitLabTarget,
	apiUrlOrPath: string,
	token: string,
	requestOptions: GitLabRequestOptions = {},
): Promise<GitLabApiResponse> {
	if (target.kind === 'local-http' && (!target.confirmed || normalizeGitLabLocalUrl(target.baseUrl) !== target.baseUrl)) {
		return { ok: false, failure: 'localOnly' };
	}
	if (!isGitLabToken(token)) {
		return { ok: false, failure: 'token' };
	}
	const { cancellation } = requestOptions;
	if (cancellation?.isCancellationRequested) {
		return { ok: false, failure: 'network' };
	}

	const baseUrl = gitLabBaseUrl(target);
	const apiPrefix = `${baseUrl}/api/v4/`;
	let endpoint: URL;
	try {
		const rawUrl = apiUrlOrPath.startsWith('http://') || apiUrlOrPath.startsWith('https://')
			? apiUrlOrPath
			: `${baseUrl}${apiUrlOrPath.startsWith('/') ? '' : '/'}${apiUrlOrPath}`;
		endpoint = new URL(rawUrl);
		const expectedBase = new URL(apiPrefix);
		if (endpoint.origin !== expectedBase.origin || !endpoint.pathname.startsWith(expectedBase.pathname) || endpoint.username || endpoint.password) {
			return { ok: false, failure: 'redirect' };
		}
	} catch {
		return { ok: false, failure: 'response' };
	}

	const maxBytes = requestOptions.maxBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
	const timeoutMs = requestOptions.timeoutMs ?? DEFAULT_TIMEOUT_MS;
	const method = requestOptions.method ?? 'GET';
	const bodyBuffer = typeof requestOptions.jsonBody !== 'undefined'
		? Buffer.from(JSON.stringify(requestOptions.jsonBody), 'utf8')
		: undefined;
	const request = target.kind === 'public' ? httpsRequest : httpRequest;
	return new Promise((resolve) => {
		let settled = false;
		const headers: Record<string, string> = {
			Accept: requestOptions.accept ?? 'application/json',
			'PRIVATE-TOKEN': token,
		};
		if (bodyBuffer) {
			headers['Content-Type'] = 'application/json';
			headers['Content-Length'] = String(bodyBuffer.length);
		}
		const options: RequestOptions = {
			method,
			agent: false,
			headers,
			// socket 使用此解析结果，不再单独解析已校验的主机名。
			lookup: target.kind === 'local-http' ? lookupLocal : undefined,
			rejectUnauthorized: true,
		};
		const req = request(endpoint, options, (res) => {
			const status = res.statusCode ?? 0;
			const isSuccess = status === 200 || status === 201 || (method === 'POST' && status === 304);
			if (!isSuccess) {
				finish({
					ok: false,
					failure: status === 401 ? 'token'
						: status === 403 ? 'permissions'
							: status === 404 ? 'notFound'
								: status >= 300 && status < 400 ? 'redirect'
									: status >= 500 ? 'network' : 'response',
				});
				res.destroy();
				return;
			}
			if (status === 304) {
				finish({ ok: true, body: Buffer.alloc(0), headers: res.headers });
				res.destroy();
				return;
			}
			const chunks: Buffer[] = [];
			let bytes = 0;
			res.on('data', (chunk: Buffer) => {
				bytes += chunk.length;
				if (bytes > maxBytes) {
					finish({ ok: false, failure: 'response' });
					res.destroy();
				} else {
					chunks.push(chunk);
				}
			});
			res.on('error', () => finish({ ok: false, failure: 'network' }));
			res.on('end', () => {
				finish({ ok: true, body: Buffer.concat(chunks), headers: res.headers });
			});
		});
		const stop = () => {
			finish({ ok: false, failure: 'network' });
			req.destroy();
		};
		const timeout = setTimeout(stop, timeoutMs);
		const subscription = cancellation?.onCancellationRequested(stop);
		function finish(result: GitLabApiResponse): void {
			if (settled) {
				return;
			}
			settled = true;
			clearTimeout(timeout);
			subscription?.dispose();
			resolve(result);
		}
		req.on('error', (error: NodeJS.ErrnoException) => {
			finish({ ok: false, failure: error.code === PRIVATE_DESTINATION_ERROR ? 'localOnly' : 'network' });
		});
		if (cancellation?.isCancellationRequested) {
			stop();
		} else {
			if (bodyBuffer) {
				req.write(bodyBuffer);
			}
			req.end();
		}
	});
}

export async function verifyGitLabIdentity(
	target: GitLabTarget,
	token: string,
	cancellation?: CancellationToken,
): Promise<GitLabVerification> {
	const response = await requestGitLabApi(target, '/api/v4/user', token, { cancellation });
	if (!response.ok) {
		return { failure: response.failure === 'notFound' ? 'response' : response.failure };
	}
	try {
		const identity: unknown = JSON.parse(response.body.toString('utf8'));
		if (isGitLabIdentity(identity)) {
			return { identity: { id: identity.id, username: identity.username } };
		}
	} catch {
		// 非 JSON 或不符合契约的响应都映射到同一错误，不透传内容。
	}
	return { failure: 'response' };
}

function alignContainerOriginToTarget(candidate: URL, confirmedBase: URL): URL {
	const aligned = new URL(candidate.toString());
	if (aligned.protocol === confirmedBase.protocol
		&& aligned.hostname.toLowerCase() === confirmedBase.hostname.toLowerCase()) {
		if (!aligned.port && confirmedBase.port) {
			aligned.port = confirmedBase.port;
		}
		const basePath = confirmedBase.pathname.replace(/\/+$/, '');
		if (basePath && aligned.pathname !== basePath && !aligned.pathname.startsWith(`${basePath}/`)) {
			aligned.pathname = `${basePath}${aligned.pathname.startsWith('/') ? '' : '/'}${aligned.pathname}`;
		}
	}
	return aligned;
}

/**
 * 将 GitLab 接口返回的同主机 URL（如 NAS 容器内缺失外层端口或实例子路径的 http_url_to_repo / web_url）
 * 对齐至当前已确认的实例根地址；异源地址原样保留。
 */
export function alignGitLabUrlToTarget(rawUrl: string, target: GitLabTarget): string {
	try {
		const candidate = new URL(rawUrl);
		const confirmedBase = new URL(gitLabBaseUrl(target));
		return alignContainerOriginToTarget(candidate, confirmedBase).toString();
	} catch {
		return rawUrl;
	}
}

function isSameGitLabInstance(candidate: URL, confirmedBase: URL): boolean {
	if (candidate.origin.toLowerCase() !== confirmedBase.origin.toLowerCase()) {
		return false;
	}
	const basePath = confirmedBase.pathname.replace(/\/+$/, '');
	return !basePath || candidate.pathname === basePath || candidate.pathname.startsWith(`${basePath}/`);
}

/**
 * 安全下载 GitLab Release 附件：
 * 1. 自动将 NAS 容器内缺失外层映射端口的同主机链接对齐到已确认的实例根地址；
 * 2. 手动跟随最多 5 次重定向：同实例请求携带 PRIVATE-TOKEN 且本地 HTTP 强制走私网 DNS 校验，
 *    重定向到异源对象存储或外部 CDN 时自动剥离 PRIVATE-TOKEN 防止令牌外泄。
 */
export async function downloadGitLabAssetBuffer(
	target: GitLabTarget,
	rawAssetUrl: string,
	token: string | undefined,
	options: { assetName?: string; maxBytes?: number; timeoutMs?: number } = {},
): Promise<Buffer> {
	if (target.kind === 'local-http' && (!target.confirmed || normalizeGitLabLocalUrl(target.baseUrl) !== target.baseUrl)) {
		throw new Error(`Failed to download release asset ${options.assetName ?? ''}: HTTP 403`.trim());
	}
	const confirmedBase = new URL(gitLabBaseUrl(target));
	let currentUrl = alignContainerOriginToTarget(new URL(rawAssetUrl, `${confirmedBase.toString().replace(/\/+$/, '')}/`), confirmedBase);
	const maxBytes = options.maxBytes ?? 100 * 1024 * 1024;
	const timeoutMs = options.timeoutMs ?? 60_000;
	const assetLabel = options.assetName ?? pathFromUrl(currentUrl);

	for (let hop = 0; hop <= 5; hop++) {
		if (currentUrl.username || currentUrl.password) {
			throw new Error(`Failed to download release asset ${assetLabel}: HTTP 400`);
		}
		const sameInstance = isSameGitLabInstance(currentUrl, confirmedBase);
		if (!sameInstance && currentUrl.protocol !== 'https:') {
			const host = unbracket(currentUrl.hostname);
			const isLoopback = host === 'localhost' || (isIP(host) !== 0 && isLocalAddress(host));
			if (!isLoopback) {
				throw new Error(`Failed to download release asset ${assetLabel}: HTTP 400`);
			}
		}

		const stepResult = await new Promise<{ kind: 'redirect'; location: string } | { kind: 'ok'; body: Buffer }>((resolve, reject) => {
			let settled = false;
			const headers: Record<string, string> = { Accept: '*/*' };
			if (sameInstance && token && isGitLabToken(token)) {
				headers['PRIVATE-TOKEN'] = token;
			}
			const reqFn = currentUrl.protocol === 'https:' ? httpsRequest : httpRequest;
			const reqOptions: RequestOptions = {
				method: 'GET',
				agent: false,
				headers,
				lookup: sameInstance && target.kind === 'local-http' ? lookupLocal : undefined,
				rejectUnauthorized: true,
			};
			const req = reqFn(currentUrl, reqOptions, (res) => {
				const status = res.statusCode ?? 0;
				if (status >= 300 && status < 400 && typeof res.headers.location === 'string' && res.headers.location.trim()) {
					done(() => resolve({ kind: 'redirect', location: res.headers.location!.trim() }));
					res.destroy();
					return;
				}
				if (status !== 200) {
					done(() => reject(new Error(`Failed to download release asset ${assetLabel}: HTTP ${status || 502}`)));
					res.destroy();
					return;
				}
				const chunks: Buffer[] = [];
				let total = 0;
				res.on('data', (chunk: Buffer) => {
					total += chunk.length;
					if (total > maxBytes) {
						done(() => reject(new Error(`Failed to download release asset ${assetLabel}: HTTP 413`)));
						res.destroy();
					} else {
						chunks.push(chunk);
					}
				});
				res.on('error', (err) => done(() => reject(err)));
				res.on('end', () => done(() => resolve({ kind: 'ok', body: Buffer.concat(chunks) })));
			});
			const timer = setTimeout(() => {
				done(() => reject(new Error('ETIMEDOUT')));
				req.destroy();
			}, timeoutMs);
			function done(fn: () => void): void {
				if (settled) {
					return;
				}
				settled = true;
				clearTimeout(timer);
				fn();
			}
			req.on('error', (err) => done(() => reject(err)));
			req.end();
		});

		if (stepResult.kind === 'ok') {
			return stepResult.body;
		}
		const nextCandidate = new URL(stepResult.location, currentUrl);
		currentUrl = sameInstance ? alignContainerOriginToTarget(nextCandidate, confirmedBase) : nextCandidate;
	}

	throw new Error(`Failed to download release asset ${assetLabel}: HTTP 310`);
}

function pathFromUrl(url: URL): string {
	return url.pathname.split('/').pop() || 'asset';
}
