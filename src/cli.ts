import process from 'node:process';
import { cac } from 'cac';
import { runDownload } from './index.js';

const minimumNodeMajor = 20;

function ensureSupportedNode(): void {
  const majorText = process.versions.node.split('.')[0];
  const major = Number.parseInt(majorText ?? '', 10);
  if (!Number.isInteger(major) || major < minimumNodeMajor) {
    throw new Error(`需要 Node.js >= ${minimumNodeMajor}，当前版本为 ${process.versions.node}。`);
  }
}

function toPositiveInteger(value: unknown, flagName: string): number {
  const numericValue = Number(value);
  if (!Number.isInteger(numericValue) || numericValue < 1) {
    throw new Error(`${flagName} 必须是正整数。`);
  }
  return numericValue;
}

async function main(): Promise<void> {
  ensureSupportedNode();

  const cli = cac('thoughts-dl');
  cli
    .command('<url>', '下载云效 Thoughts 知识库为 Markdown')
    .option('--ticket <ticket>', 'login_aliyunid_ticket 值')
    .option('--cookie <cookie>', '原始 Cookie 请求头，仅用于调试')
    .option('-d, --dist-dir <dir>', '输出目录', { default: 'download' })
    .option('--ignore-assets', '跳过图片和附件下载')
    .option('--concurrency <count>', '文档并发数', { default: '3' })
    .option('--resource-concurrency <count>', '资源并发数', { default: '2' })
    .option('--retry <count>', '失败重试次数', { default: '3' })
    .action(async (url: string, options: Record<string, unknown>) => {
      const ticket = typeof options.ticket === 'string' ? options.ticket : undefined;
      const cookie = typeof options.cookie === 'string' ? options.cookie : undefined;
      if ((ticket === undefined || ticket.length === 0) && (cookie === undefined || cookie.length === 0)) {
        throw new Error('必须提供 --ticket 或 --cookie。');
      }
      if (ticket !== undefined && cookie !== undefined) {
        throw new Error('--ticket 和 --cookie 只能提供一个。');
      }

      const result = await runDownload({
        url,
        ticket,
        cookie,
        distDir: String(options.distDir ?? 'download'),
        ignoreAssets: Boolean(options.ignoreAssets),
        concurrency: toPositiveInteger(options.concurrency, '--concurrency'),
        resourceConcurrency: toPositiveInteger(options.resourceConcurrency, '--resource-concurrency'),
        retry: toPositiveInteger(options.retry, '--retry'),
        progress: process.stdout.isTTY
      });

      process.stdout.write(
        `完成：workspace=${result.workspaceId} completed=${result.completed} skipped=${result.skipped} failed=${result.failed} output=${result.outputDir}\n`
      );
    });

  cli.help();
  cli.version('0.1.0');
  cli.parse();
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
});
