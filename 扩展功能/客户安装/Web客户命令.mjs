import { spawn } from 'node:child_process';
import { readFile, writeFile, chmod } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { webInstallPaths, readState, versionPath, installWebDirectory } from './Web安装目录.mjs';
import { runWebSupervisor, ownedProcess } from './Web安装管理器.mjs';
import { verifySignedWebDirectory } from './Web安装包核验.mjs';
import { WEB_REPOSITORY, WEB_MANIFEST_NAMES, webReleaseAssetName, fail } from './Web发布协议.mjs';
import { readReleaseAsset } from '../软件更新/github-assets.mjs';
import { readWebAddress, waitWebAddress } from './Web运行地址.mjs';
import { acceptsWebRelease } from '../软件更新/更新发布渠道.mjs';
import { ensureDesktopEntry, openWorkbenchAddress } from './客户桌面入口.mjs';
import { recoverWaitingUpgrade } from './升级等待恢复.mjs';
import { repairInstalledDesktopEntry } from './修复桌面入口.mjs';
import { 创建桌面启动反馈, 带桌面反馈启动, 桌面启动助手名称 } from './桌面启动反馈.mjs';
import { 创建有界运行日志 } from '../本机服务/有界运行日志.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url)), paths = webInstallPaths();
const ignoreProgress = () => {};

async function startWorkbench(onProgress = ignoreProgress) {
  const state = await readState(paths.state), running = await readState(paths.lock);
  if (!state?.current) fail('web_install_required');
  await ensureDesktopEntry(paths);
  if (running) {
    if (!ownedProcess(running)) fail('update_recovery_required');
  } else {
    onProgress('starting', '正在启动工作台');
    const packageRoot = versionPath(paths, state.current);
    await verifySignedWebDirectory(packageRoot, { releaseVersion: state.current.version });
    const child = spawn(join(packageRoot, 'runtime/node'), [join(packageRoot, '扩展功能/客户安装/Web客户命令.mjs'), 'supervisor'], {
      cwd: packageRoot, detached: true, stdio: 'ignore', env: { PATH: '/usr/bin:/bin', LANG: 'en_US.UTF-8' } });
    child.unref();
  }
  onProgress('waiting', '正在准备工作区');
  return waitWebAddress(paths, ownedProcess);
}

async function startDesktopWorkbench() {
  const log = join(paths.root, '桌面启动.log');
  return 带桌面反馈启动({
    async readReady() {
      const state = await readState(paths.state), running = await readState(paths.lock);
      const address = await readWebAddress(paths, running, state, ownedProcess);
      if (!address) return null;
      await ensureDesktopEntry(paths);
      return { running: true, address, version: state.current.version };
    },
    start: startWorkbench,
    open: openWorkbenchAddress,
    createFeedback: () => 创建桌面启动反馈({
      runtime: tmpdir(),
      log,
      logo: join(root, '扩展功能/客户安装/工作台图标.icns'),
      ensureAssistant: () => join(root, '系统助手', 桌面启动助手名称),
    }),
    log: 创建有界运行日志(log),
  });
}

async function bootstrapProof() {
  const m = JSON.parse(await readFile(join(root, '工作台发布.json')));
  if (m.repository !== WEB_REPOSITORY || !/^[0-9A-Za-z.+-]+$/.test(m.version)) fail('web_package_invalid');
  // 公共固定仓库、固定标签；不接收网页、参数或环境变量提供的URL/Token/公钥。
  const response = await fetch(`https://api.github.com/repos/${WEB_REPOSITORY}/releases/tags/web-v${m.version}`, {
    redirect: 'error', signal: AbortSignal.timeout(30000), headers: { accept: 'application/vnd.github+json', 'user-agent': 'AI-Workbench-WebInstaller' } });
  if (!response.ok || Number(response.headers.get('content-length')) > 1024 * 1024) fail('web_release_unavailable');
  let size = 0; const chunks = [];
  for await (const bytes of response.body) { size += bytes.length; if (size > 1024 * 1024) fail('web_release_unavailable'); chunks.push(bytes); }
  const release = JSON.parse(Buffer.concat(chunks));
  if (!acceptsWebRelease(release, { developerMode: true }) || release.tag_name !== 'web-v' + m.version || !Array.isArray(release.assets)) fail('web_release_unavailable');
  for (const [index, name] of WEB_MANIFEST_NAMES.entries()) {
    const assets = release.assets.filter(a => a.name === webReleaseAssetName(name) && a.state === 'uploaded');
    if (assets.length !== 1) fail('release_assets_invalid');
    const bytes = await readReleaseAsset({ repository: WEB_REPOSITORY, token: '', asset: assets[0], maxBytes: index === 0 ? 65536 : 64, signal: AbortSignal.timeout(30000) });
    // 覆盖的仅为公共验签证据；包内任意业务文件不在此写入范围。
    await writeFile(join(root, name), bytes, { mode: 0o600 }); await chmod(join(root, name), 0o600);
  }
}
export async function customerCommand(operation) {
  if (process.platform !== 'darwin' || process.arch !== 'arm64') fail('architecture_unsupported');
  if (operation === 'install') {
    await bootstrapProof();
    const result = await installWebDirectory(root);
    await ensureDesktopEntry(paths);
    console.log('安装完成。个人数据与旧工作台均已保留。请双击桌面“生图工作台.app”或“启动工作台.command”。');
    return result.identity;
  }
  if (operation === 'supervisor') return runWebSupervisor();
  if (operation === 'repair-desktop') {
    try { await verifySignedWebDirectory(root); }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      await bootstrapProof();
      await verifySignedWebDirectory(root);
    }
    const result = await repairInstalledDesktopEntry(paths);
    console.log('AI-Workbench桌面入口已修复：' + result.path);
    return result;
  }
  if (operation === 'recover-update') {
    try { await verifySignedWebDirectory(root); }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      await bootstrapProof();
      await verifySignedWebDirectory(root);
    }
    const result = await recoverWaitingUpgrade(paths, { report: value => console.log(value) });
    await ensureDesktopEntry(paths);
    await openWorkbenchAddress(result.address);
    console.log('升级已完成并通过健康检查，正在打开工作台。');
    return result;
  }
  if (operation === 'start') return startWorkbench();
  if (operation === 'desktop-start') return startDesktopWorkbench();
  const state = await readState(paths.state), running = await readState(paths.lock);
  if (operation === 'status') return { installed: Boolean(state), running: Boolean(ownedProcess(running)), version: state?.current?.version, phase: state?.phase,
    address: await readWebAddress(paths, running, state, ownedProcess) };
  if (operation === 'stop') {
    if (!ownedProcess(running)) fail('web_process_unowned');
    process.kill(running.pid, 'SIGTERM'); return { stopping: true };
  }
  fail('invalid_request');
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 3) fail('invalid_request');
  try { const result = await customerCommand(process.argv[2]); if (result?.address) console.log('工作台已就绪，请打开：' + result.address); if (result) console.log(JSON.stringify(result)); }
  catch (e) { console.error(e.code === 'update_recovery_browsers_open' ? e.message : e.code === 'web_process_unowned'
    ? '操作未完成：无法确认原安装管理器的身份（web_process_unowned）。未停止未知进程，现有版本与个人数据保留；请保留工作台日志，不要删除运行锁。'
    : '操作未完成：' + (e.code || 'web_operation_failed') + '。现有版本与个人数据保留。'); process.exitCode = 1; }
}
