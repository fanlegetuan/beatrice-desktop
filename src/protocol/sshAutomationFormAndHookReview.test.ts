/**
 * [INPUT]: NSH 本地演示身份与合成工作区。
 * [OUTPUT]: 对照旧版 D-23 的表单能力及 D-84 的保存反馈。
 * [POS]: 置于隔离副本 src/protocol。只操作本地表单，不启动调度或执行命令。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
import { expect, open, test } from "nsh/test";

for (const scenario of ["D-23", "D-84"] as const) {
  test("自动化表单 " + scenario, async () => {
    await using app = await open("../../App.tsx", {
      width: 1440, height: 900, platform: "windows", reducedMotion: true,
    });
    await app.waitFor("id:login-view");
    await app.host.send("enterDemo");
    await app.waitFor("id:solo-workspace");
    if (app.shows("id:solo-interrupted-banner")) await app.press("id:solo-resume-dismiss-btn");
    await app.press("id:solo-nav-automations");
    await app.waitFor("id:auto-new-toggle-btn");
    await app.press("id:auto-new-toggle-btn");
    await app.waitFor("id:auto-new-name");
    if (scenario === "D-23") {
      await app.press("id:auto-new-ws");
      await app.press("text:ssh://dev-227/srv/beatrice (ssh)");
      await app.waitFor("text:ssh://dev-227/srv/beatrice");
      const script = app.shows("id:auto-new-mode-script");
      const prehook = app.shows("id:auto-new-prehook");
      const reason = app.texts().some(t => /SSH/i.test(t) && /不支持|不可用|unavailable|not supported/i.test(t));
      console.log("AUTO14=" + JSON.stringify({scenario,script,prehook,reason}));
      expect(script).toBe(false);
      expect(prehook).toBe(false);
      expect(reason).toBe(true);
    } else {
      const title = "acc-b14-invalid-hook";
      await app.type("id:auto-new-name", title);
      await app.type("id:auto-new-prompt", "仅作表单核验");
      await app.press("id:auto-prehook-enable-toggle");
      await app.waitFor("id:auto-new-prehook");
      await app.type("id:auto-new-prehook", 'echo "acc-unterminated');
      await app.press("id:auto-new-submit");
      await app.wait(300);
      const editor = app.shows("id:auto-form-panel");
      const error = app.shows("id:auto-form-error");
      const nameVisible = app.texts().some(t => t.includes(title));
      console.log("AUTO14=" + JSON.stringify({scenario,editor,error,nameVisible}));
      expect(editor).toBe(true);
      expect(error).toBe(true);
    }
  });
}
