// ---------------------------------------------------------------------------
// modules/utils.ts — 模块管理器共享工具函数
// ---------------------------------------------------------------------------

import { CsmModuleEntry, ModuleProviderKind } from './types';

/**
 * 将模块条目转换为唯一标识键。
 * GitHub 条目保持原有 `owner/name` 格式零迁移；
 * GitLab 条目以 `gitlab:<baseUrl>:<projectId>` 隔离，避免双源同名仓库冲突。
 */
export function getModuleKey(entry: CsmModuleEntry): string {
	if (entry.provider === 'gitlab') {
		const baseUrl = (entry.providerBaseUrl ?? 'https://gitlab.com').replace(/\/+$/, '');
		const targetId = typeof entry.projectId === 'number' && entry.projectId > 0
			? String(entry.projectId)
			: `${entry.owner}/${entry.name}`;
		return `gitlab:${baseUrl}:${targetId}`;
	}
	return `${entry.owner}/${entry.name}`;
}

/**
 * 根据模块远端仓库地址识别来源平台（用于工作区已管理卡片展示源图标）。
 * `method: local` 等无远端地址条目返回 undefined。
 */
export function inferProviderFromSourceUrl(sourceUrl: string | undefined, gitlabBaseUrl?: string): ModuleProviderKind | undefined {
	const value = sourceUrl?.trim();
	if (!value) {
		return undefined;
	}
	if (/^(?:https?:\/\/|ssh:\/\/git@|git@)github\.com(?:[:/]|$)/i.test(value)) {
		return 'github';
	}
	if (gitlabBaseUrl) {
		const normalizedBase = gitlabBaseUrl.trim().replace(/\/+$/, '').toLowerCase();
		if (normalizedBase && value.toLowerCase().startsWith(normalizedBase)) {
			return 'gitlab';
		}
	}
	if (/^(?:https?:\/\/|ssh:\/\/|git@)/i.test(value)) {
		return 'gitlab';
	}
	return undefined;
}

/** 按最大长度截断文本，超出部分用 "..." 替代。 */
export function truncate(text: string, maxLength: number): string {
	if (maxLength <= 0) { return ''; }
	if (text.length <= maxLength) {
		return text;
	}
	if (maxLength <= 3) {
		return text.slice(0, maxLength);
	}
	return `${text.slice(0, maxLength - 3)}...`;
}
