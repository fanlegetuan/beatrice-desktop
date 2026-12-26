/**
 * [INPUT]:  Feedback about the product an agent has put together with the user.
 * [OUTPUT]: The set `beatrice_issue`: shows it to the user and submits what they make of it, with where it came from.
 * [POS]:    `src/desktop-tools/`. Upstream: `main/github-issue/githubIssueSubmitService.ts`. The program of the server
 *           describes the tool itself and asks `issue/submit`.
 */
import { platform } from "nsh";
import type { Conversation, ToolProvider } from "../agent/desktop/providers";
import { done, failed } from "../agent/desktop/toolServer";
import { getAppVersionSummary } from "../utils/updaterModel";
import { currentLocale, tr } from "../i18n";
import { clientLogs, sanitizeLogText } from "../utils/diagnostics";
import { desktopToolsHost } from "./hostBridge";
import { createFeedbackIssue } from "../transport/nodeP2Client";
import { redactSensitive } from "../utils/redactSensitive";
import { messageOf } from "../utils/errors";

const CONFIRM_MS = 9 * 60_000;
const [MAX_TITLE, MAX_BODY] = [200, 5_000];
const LOG_AGE_MS = 2 * 60 * 60_000;
const MAX_LOG_LINES = 24;

/** The latest of this client's own log, without anything that names a person, a folder or an address. */
function recentLog(now = Date.now()): string {
  const lines = clientLogs()
    .filter((entry) => Date.parse(entry.ts) >= now - LOG_AGE_MS)
    .slice(-MAX_LOG_LINES)
    .map((entry) => {
      const text = redactSensitive(sanitizeLogText(entry.message)).text.replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]+/gi, "[REDACTED:url]").replace(/\s+/g, " ");
      return `- ${entry.ts} [${entry.level.toUpperCase()}] [${entry.scope}] ${text}`.slice(0, 300);
    });
  return `\n\n---\n## 相关日志\n\n${lines.join("\n") || "（最近两小时没有记录）"}`;
}

function openTools({ sessionId, engine }: Conversation) {
  const { askAboutFeedback, credentials, refreshCurrentCredentials, sessions } = desktopToolsHost();
  async function submit(input: Record<string, unknown>) {
    const creds = credentials();
    if (!creds) return failed("没有登录，反馈未提交。", "AUTH_NOT_READY");
    const title = redactSensitive(String(input.title ?? "").trim());
    const body = redactSensitive(`${String(input.body ?? "").trim().slice(0, 4_000)}${input.includeRelatedLogs === true ? recentLog() : ""}`);
    if (!title.text || !body.text) return failed("标题和正文都不能为空。", "SERVER_ERROR");
    const draft = { title: title.text.slice(0, MAX_TITLE), body: body.text, type: input.type === "feature" ? ("feature" as const) : ("bug" as const), publicName: creds.displayName || creds.username || tr("issueAgent.confirm.anonymous") };
    const answer = await askAboutFeedback(draft, CONFIRM_MS);
    if (!answer.confirmed) {
      return answer.reason === "timeout"
        ? failed("确认卡片超时未响应,本次未提交。告知用户可以再说一声重新发起。", "CONFIRM_TIMEOUT")
        : failed("用户取消了本次 issue 提交。如实告知即可,不要换参数自动重试。", "USER_CANCELLED");
    }
    const final = answer.draft;
    const facts = [
      "",
      "",
      "***",
      "",
      `**客户端版本**: ${getAppVersionSummary().version} (nsh)`,
      `**OS**: ${platform.os}`,
      `**Harness**: ${engine === "codex" ? "Codex" : "Claude Code"}`,
      `**Model ID**: \`${(sessions().find((session) => session.id === sessionId)?.model ?? "unknown").replaceAll("`", "")}\``,
      `**界面语言**: ${currentLocale()}`,
    ].join("\n");
    try {
      const made = await createFeedbackIssue(
        creds,
        { title: final.title, body: `${final.body.slice(0, MAX_BODY - facts.length)}${facts}`, type: final.type, public_name: final.publicName },
        refreshCurrentCredentials,
      );
      return done({
        issueNumber: made.number,
        issueUrl: made.url,
        finalTitle: final.title,
        editedByUser: final.title !== draft.title || final.body !== draft.body || final.type !== draft.type,
        privacyRedacted: title.hits + body.hits > 0,
      });
    } catch (err) {
      return failed(`服务端拒绝或异常,issue 未提交: ${messageOf(err)}`, "SERVER_ERROR");
    }
  }
  return { tools: [], call: (_name: string, input: Record<string, unknown>) => submit(input) };
}

export const feedbackTool: ToolProvider = {
  name: "beatrice_issue",
  program: ["/opt/awb/cc-mgr/beatrice-helper.cjs"],
  offer: () => ({}),
  open: openTools,
};
