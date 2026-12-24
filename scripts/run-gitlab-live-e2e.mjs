#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runTests } from '@vscode/test-electron';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const envFilePath = path.join(repoRoot, '.tmp', 'gitlab-e2e.env');
const reportFilePath = path.join(repoRoot, '.tmp', 'gitlab-e2e-report.json');
const e2eWorkspacePath = path.join(repoRoot, '.tmp', 'e2e-workspace');

function parseEnvFile(filePath) {
	if (!fs.existsSync(filePath)) {
		throw new Error(`未找到配置文件：${filePath}`);
	}
	const result = {};
	const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
	for (const rawLine of lines) {
		const line = rawLine.trim();
		if (!line || line.startsWith('#')) {
			continue;
		}
		const eqIdx = line.indexOf('=');
		if (eqIdx <= 0) {
			continue;
		}
		const key = line.slice(0, eqIdx).trim();
		let val = line.slice(eqIdx + 1).trim();
		if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith('\'') && val.endsWith('\''))) {
			val = val.slice(1, -1);
		}
		result[key] = val;
	}
	return result;
}

function resolveLocalVSCodeExecutable() {
	const candidates = [
		process.env.VSCODE_EXECUTABLE_PATH,
		path.join(process.env.LOCALAPPDATA ?? '', 'Programs', 'Microsoft VS Code', 'Code.exe'),
		path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Microsoft VS Code', 'Code.exe'),
	].filter(Boolean);
	return candidates.find((p) => fs.existsSync(p));
}

function resolveSystemGitDir() {
	const winGitCmd = path.join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Git', 'cmd');
	return fs.existsSync(path.join(winGitCmd, 'git.exe')) ? winGitCmd : undefined;
}

function makeWritableRecursive(targetPath) {
	if (!fs.existsSync(targetPath)) {
		return;
	}
	const stat = fs.lstatSync(targetPath);
	if (stat.isSymbolicLink()) {
		return;
	}
	if (stat.isDirectory()) {
		for (const item of fs.readdirSync(targetPath)) {
			makeWritableRecursive(path.join(targetPath, item));
		}
	}
	try {
		fs.chmodSync(targetPath, stat.isDirectory() ? 0o700 : 0o600);
	} catch {
		// ignore chmod errors on cleanup
	}
}

function prepareCleanWorkspace(wsDir, gitBin) {
	makeWritableRecursive(wsDir);
	fs.rmSync(wsDir, { recursive: true, force: true });
	fs.mkdirSync(path.join(wsDir, 'csm', 'unmanaged-e2e-mod'), { recursive: true });
	fs.writeFileSync(
		path.join(wsDir, 'demo.lvproj'),
		'<?xml version="1.0" encoding="UTF-8"?><Project Type="Project" LVVersion="20008000"></Project>\n',
		'utf8',
	);
	fs.writeFileSync(path.join(wsDir, 'csm', 'unmanaged-e2e-mod', 'README.md'), '# E2E Temporary Module\n', 'utf8');
	fs.writeFileSync(path.join(wsDir, 'csm', 'unmanaged-e2e-mod', 'fixture.vi'), 'placeholder', 'utf8');

	execFileSync(gitBin, ['init', '--initial-branch=main'], { cwd: wsDir, stdio: 'ignore' });
	execFileSync(gitBin, ['config', 'user.name', 'CSM E2E Runner'], { cwd: wsDir, stdio: 'ignore' });
	execFileSync(gitBin, ['config', 'user.email', 'e2e@local.invalid'], { cwd: wsDir, stdio: 'ignore' });
	execFileSync(gitBin, ['add', 'demo.lvproj'], { cwd: wsDir, stdio: 'ignore' });
	execFileSync(gitBin, ['commit', '-m', 'chore: init e2e workspace'], { cwd: wsDir, stdio: 'ignore' });
}

async function main() {
	// 当前脚本进入 Node 运行时后立即移除 ELECTRON_RUN_AS_NODE 与外部 Git 参数覆盖，
	// 确保 @vscode/test-electron 拉起的子 Code.exe 正常以桌面 Extension Host 模式启动。
	delete process.env.ELECTRON_RUN_AS_NODE;
	delete process.env.GIT_CONFIG_PARAMETERS;
	delete process.env.GIT_CONFIG_COUNT;

	const cfg = parseEnvFile(envFilePath);
	const gitlabUrl = (cfg.CSM_E2E_GITLAB_URL || process.env.CSM_E2E_GITLAB_URL || '').trim();
	const gitlabPat = (cfg.CSM_E2E_GITLAB_PAT || process.env.CSM_E2E_GITLAB_PAT || '').trim();

	if (!gitlabUrl || !gitlabPat) {
		console.error('请在 .tmp/gitlab-e2e.env 中填写 CSM_E2E_GITLAB_URL 与 CSM_E2E_GITLAB_PAT 后再运行。');
		process.exit(2);
	}

	const gitDir = resolveSystemGitDir();
	const gitBin = gitDir ? path.join(gitDir, 'git.exe') : 'git';
	prepareCleanWorkspace(e2eWorkspacePath, gitBin);
	if (fs.existsSync(reportFilePath)) {
		fs.rmSync(reportFilePath, { force: true });
	}

	const vscodeExecutablePath = resolveLocalVSCodeExecutable();
	const childEnv = { ...process.env };
	// 重要：当由 Code.exe + ELECTRON_RUN_AS_NODE=1 启动本脚本时，必须移除该变量，
	// 否则被拉起的测试版 VS Code 会退化为纯 Node 进程而无法启动 Extension Host！
	delete childEnv.ELECTRON_RUN_AS_NODE;
	delete childEnv.GIT_CONFIG_PARAMETERS;
	delete childEnv.GIT_CONFIG_COUNT;
	if (gitDir) {
		childEnv.PATH = `${gitDir}${path.delimiter}${childEnv.PATH ?? ''}`;
	}

	let exitCode = 1;
	try {
		exitCode = await runTests({
			vscodeExecutablePath,
			reuseMachineInstall: false,
			extensionDevelopmentPath: repoRoot,
			extensionTestsPath: path.join(repoRoot, 'out', 'test', 'gitlabLiveE2eRunner.js'),
			launchArgs: [
				e2eWorkspacePath,
				'--disable-extensions',
				'--disable-workspace-trust',
				'--skip-welcome',
				'--skip-release-notes',
			],
			extensionTestsEnv: {
				...childEnv,
				ELECTRON_RUN_AS_NODE: undefined,
				CSM_E2E_GITLAB_URL: gitlabUrl,
				CSM_E2E_GITLAB_PAT: gitlabPat,
				CSM_E2E_TEST_STAR: cfg.CSM_E2E_TEST_STAR ?? '1',
				CSM_E2E_ALLOW_CREATE_REPO: cfg.CSM_E2E_ALLOW_CREATE_REPO ?? '0',
				CSM_E2E_REPORT_PATH: reportFilePath,
			},
		});
	} finally {
		makeWritableRecursive(e2eWorkspacePath);
		fs.rmSync(e2eWorkspacePath, { recursive: true, force: true });
	}

	if (fs.existsSync(reportFilePath)) {
		console.log('\n=== GitLab Live E2E Report (.tmp/gitlab-e2e-report.json) ===');
		console.log(fs.readFileSync(reportFilePath, 'utf8'));
	}
	process.exit(exitCode);
}

main().catch((err) => {
	const rawMsg = err instanceof Error ? err.message : String(err);
	console.error('E2E runner failed:', rawMsg);
	process.exit(1);
});
