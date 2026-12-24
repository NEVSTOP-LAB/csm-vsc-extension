import * as vscode from 'vscode';
import { COMMAND_IDS } from './constants';
import { GitHubModuleService } from './githubModuleService';
import { getGitLabScopeKey, GitLabSession } from './gitlabAuthService';
import { GitLabCatalogError, GitLabCatalogService } from './gitlabCatalogService';
import { gitLabBaseUrl } from './gitlabIdentity';
import { Logger } from './logger';
import { t } from '../i18n';
import { ReadmeAssetCache } from './readmeAssetCache';
import { CsmModuleEntry } from './types';

export interface ReadmePreviewServiceDeps {
    readmeCache: Record<string, string>;
    readmeAssetCache: ReadmeAssetCache;
    githubService: Pick<GitHubModuleService, 'fetchReadme'>;
    gitlabCatalogService?: Pick<GitLabCatalogService, 'fetchReadme' | 'fetchRepositoryFile'>;
    getGitLabSession?: () => Promise<GitLabSession | undefined>;
    onGitLabTokenRejected?: (session: GitLabSession) => void;
    logger: Logger;
    ensureToken: (interactive: boolean) => Promise<string | undefined>;
}

export function getUnavailableReadmeMarkdown(): string {
    return `${t('readmeUnavailableTitle')}\n\n${t('readmeUnavailableBody')}`;
}

async function promptManageAccounts(message: string): Promise<void> {
    const actionLabel = t('manageAccounts');
    const chosen = await vscode.window.showWarningMessage(message, actionLabel);
    if (chosen === actionLabel) {
        await vscode.commands.executeCommand(COMMAND_IDS.manageAccounts);
    }
}

export async function loadReadmeMarkdown(
    entry: CsmModuleEntry,
    options: { warnOnMissingSession: boolean },
    deps: ReadmePreviewServiceDeps,
): Promise<string | undefined> {
    if (entry.provider === 'gitlab') {
        const session = await deps.getGitLabSession?.();
        if (!session || (entry.providerBaseUrl && gitLabBaseUrl(session.target) !== entry.providerBaseUrl)) {
            if (options.warnOnMissingSession) {
                void promptManageAccounts(t('gitlabSignInRequiredForReadme'));
                return undefined;
            }
            return '';
        }
        const scopeKey = getGitLabScopeKey(session);
        const key = `${scopeKey}:${entry.projectId ?? `${entry.owner}/${entry.name}`}:${entry.defaultBranch}`;
        if (Object.prototype.hasOwnProperty.call(deps.readmeCache, key)) {
            return deps.readmeCache[key];
        }
        const cachedMarkdown = await deps.readmeAssetCache.readMarkdown(entry, scopeKey);
        if (typeof cachedMarkdown === 'string') {
            deps.readmeCache[key] = cachedMarkdown;
            return cachedMarkdown;
        }
        if (!deps.gitlabCatalogService) {
            return '';
        }
        try {
            const fetched = await deps.gitlabCatalogService.fetchReadme(session.target, session.token, entry);
            await deps.readmeAssetCache.saveMarkdown(entry, fetched.markdown || getUnavailableReadmeMarkdown(), {
                scopeKey,
                readmePath: fetched.readmePath,
                loadRelativeAsset: fetched.markdown
                    ? (repoRelativePath) => deps.gitlabCatalogService!.fetchRepositoryFile(session.target, session.token, entry, repoRelativePath)
                    : undefined,
            });
            const localized = await deps.readmeAssetCache.readMarkdown(entry, scopeKey);
            const finalMarkdown = localized ?? fetched.markdown;
            deps.readmeCache[key] = finalMarkdown;
            return finalMarkdown;
        } catch (error) {
            if (error instanceof GitLabCatalogError) {
                if (error.failure === 'token') {
                    deps.onGitLabTokenRejected?.(session);
                    if (options.warnOnMissingSession) {
                        void promptManageAccounts(t('gitlabBadToken'));
                        return undefined;
                    }
                } else if (error.failure === 'permissions') {
                    if (options.warnOnMissingSession) {
                        void promptManageAccounts(t('gitlabReadApiRequired'));
                        return undefined;
                    }
                } else if (options.warnOnMissingSession) {
                    void vscode.window.showWarningMessage(t('gitlabNetwork'));
                    return undefined;
                }
            }
            deps.logger.warn(`Failed to fetch GitLab README for ${entry.owner}/${entry.name}: ${error instanceof Error ? error.message : String(error)}`);
            return '';
        }
    }

    const key = getReadmeCacheKey(entry);
    let readme = Object.prototype.hasOwnProperty.call(deps.readmeCache, key)
        ? deps.readmeCache[key]
        : undefined;
    if (typeof readme !== 'string') {
        const cachedMarkdown = await deps.readmeAssetCache.readMarkdown(entry);
        if (typeof cachedMarkdown === 'string') {
            readme = cachedMarkdown;
            deps.readmeCache[key] = cachedMarkdown;
        }
    }
    if (typeof readme === 'string') {
        return readme;
    }

    const token = await deps.ensureToken(false);
    if (!token && entry.visibility === 'private') {
        if (options.warnOnMissingSession) {
            void vscode.window.showWarningMessage(t('noCachedReadmeAndNoSession'));
            return undefined;
        }
        return '';
    }

    try {
        readme = await deps.githubService.fetchReadme(entry.owner, entry.name, token);
        deps.readmeCache[key] = readme;
        await deps.readmeAssetCache.saveMarkdown(entry, readme);
        return readme;
    } catch (error) {
        deps.logger.warn(`Failed to fetch README for ${entry.owner}/${entry.name}: ${error instanceof Error ? error.message : String(error)}`);
        deps.readmeCache[key] = '';
        return '';
    }
}

/**
 * 使用 VS Code 内置 Markdown 预览打开模块 README。
 * 确保 README 已缓存到磁盘后，调用 markdown.showPreview 命令。
 */
export async function openBuiltinReadmePreview(
    entry: CsmModuleEntry,
    deps: ReadmePreviewServiceDeps,
): Promise<void> {
    const readme = await loadReadmeMarkdown(entry, { warnOnMissingSession: true }, deps);
    if (typeof readme === 'undefined') {
        return;
    }

    if (entry.provider === 'gitlab') {
        const session = await deps.getGitLabSession?.();
        if (!session) {
            return;
        }
        const scopeKey = getGitLabScopeKey(session);
        const markdownUri = deps.readmeAssetCache.getMarkdownUri(entry, scopeKey);
        await vscode.commands.executeCommand('markdown.showPreview', markdownUri);
        return;
    }

    const markdownContent = readme || getUnavailableReadmeMarkdown();

    // 确保 markdown 已缓存到磁盘
    await deps.readmeAssetCache.saveMarkdown(entry, markdownContent);
    const markdownUri = deps.readmeAssetCache.getMarkdownUri(entry);

    // 打开 VS Code 内置 Markdown 预览
    await vscode.commands.executeCommand('markdown.showPreview', markdownUri);
}

function getReadmeCacheKey(entry: CsmModuleEntry): string {
    return `${entry.owner}/${entry.name}`;
}