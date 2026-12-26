/**
 * Beatrice AWB Login Screen — pixel-exact port of upstream Electron:
 *   - `components/login/loginDesignTokens.ts`  (STAGE 1819×2098, HERO 934, WORDMARK 607×145, SLOGAN 453.22×129.12)
 *   - `components/login/loginScale.ts`         (desktopScale, brandPlacement, panelPlacement, sloganShiftX, PANEL_FIXED_SCALE=0.5)
 *   - `components/login/LoginBrandStage.tsx`   (opaque login-bg-base, @2x hero/wordmark/slogan at exact sub-pixel coordinates)
 *   - `components/login/LoginPage.awb.tsx`     (340×250 r18 panel, 3×270×26 pill inputs at y=69/99/129, 270×40 CTA at y=159)
 */
import { Image, openUrl, platform, signal, Text, View } from "nsh";
import { Button, Input } from "nsh/base";
import loginHero from "../../../assets/login/hero.webp";
import loginSloganDark from "../../../assets/login/slogan-dark.png";
import loginSloganLight from "../../../assets/login/slogan.png";
import loginWordmarkDark from "../../../assets/login/wordmark-dark.webp";
import loginWordmarkLight from "../../../assets/login/wordmark.webp";
import { TITLE_BAR_HEIGHT } from "../../components/layout/chromeLayoutModel";
import { WindowControls } from "../../components/layout/WindowControls";
import { WINDOW_DRAG_DESKTOP, WINDOW_NO_DRAG_DESKTOP } from "../../components/layout/windowDrag";
import { showToast } from "../../components/ui";
import { PillButton, paint } from "../../components/ui/SettingsPrimitives";
import { TeamDialogShell } from "../../components/ui/TeamDialogShell";
import { currentLocale, tr, trVars } from "../../i18n";
import {
  authBusy,
  authError,
  connectionMode,
  enterOfflineWithSavedSession,
  isMacLocalNetworkError,
  loginCpUrl,
  loginPassword,
  loginUsername,
  offlineFallbackCreds,
  signInReal,
  signedOutMessage,
  signedOutReason,
} from "../../state/appStore";
import { buildDiagnosticsJson, reportSilentError } from "../../state/diagnosticsStore";
import { compositeHexOver } from "../../theme/elevation";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";
import { saveBytesLocally } from "../../utils/desktopDownload";
import { getAppVersionSummary } from "../../utils/updaterModel";

// Exact upstream constants from `components/login/loginDesignTokens.ts` & `loginScale.ts`.
const STAGE_W = 1819;
const STAGE_H = 2098;
const HERO = { x: 443, y: 275, size: 934 } as const;
const WORDMARK = { x: 606, y: 1046, width: 607, height: 145 } as const;
const SLOGAN = { x: 1194, y: 866, width: 453.22, height: 129.12 } as const;
const LOGIN_GROUP = { yDefault: 1229, width: 680, height: 620 } as const;
const PANEL = { width: 680, height: 500, radius: 36 } as const;
const PANEL_SCALE = 0.5;

function computeDesktopScale(w: number, h: number): number {
  const heightFit = h / STAGE_H;
  const panelGuard = (w - 24) / 680;
  return Math.min(1, heightFit, panelGuard);
}

function computeSloganShiftX(w: number, scale: number): number {
  const visibleHalf = w / 2 / scale;
  const overflow = 1647.22 - STAGE_W / 2 + 20 - visibleHalf;
  return overflow > 0 ? -Math.ceil(overflow) : 0;
}

function computePanelPlacement(w: number, h: number): { centerX: number; topY: number } {
  const brandScale = computeDesktopScale(w, h);
  const panelHeight = LOGIN_GROUP.height * PANEL_SCALE;
  const wordmarkBottomY = h / 2 + (WORDMARK.y + WORDMARK.height - STAGE_H / 2) * brandScale;
  let topY = wordmarkBottomY;
  topY = Math.min(topY, h - 24 - panelHeight);
  topY = Math.max(topY, 24);
  return {
    centerX: w / 2 + (910 - STAGE_W / 2) * PANEL_SCALE,
    topY,
  };
}

function computeBrandPlacement(w: number, h: number): { scale: number; translateY: number } {
  const base = computeDesktopScale(w, h);
  const { topY: panelTop } = computePanelPlacement(w, h);
  const protectedBottomDesignY = WORDMARK.y + WORDMARK.height;
  const blockTop = h / 2 + (HERO.y - STAGE_H / 2) * base;
  const blockBottom = h / 2 + (protectedBottomDesignY - STAGE_H / 2) * base;
  const overflow = blockBottom - panelTop;
  if (overflow <= 0) return { scale: base, translateY: 0 };
  const maxShift = blockTop - 12;
  if (overflow <= maxShift) return { scale: base, translateY: -overflow };
  const protectedHeight = protectedBottomDesignY - HERO.y;
  const scale2 = Math.max(panelTop - 12, 0) / protectedHeight;
  const blockTop2 = h / 2 + (HERO.y - STAGE_H / 2) * scale2;
  return { scale: scale2, translateY: 12 - blockTop2 };
}

/** Beatrice Control Plane login screen with explicit local interactive demo entry. */
export function LoginView() {
  const tokens = () => activeTheme().tokens;
  const isDark = () => activeTheme().type === "dark";
  const isMac = platform.os === "macos";

  const viewportW = signal(1440);
  const viewportH = signal(900);
  const focusedField = signal<"url" | "user" | "pass" | null>(null);
  const logSupportOpen = signal(false);
  const savingLogs = signal(false);

  async function saveLoginDiagnosticsLogs(): Promise<void> {
    if (savingLogs()) return;
    savingLogs.set(true);
    try {
      const text = buildDiagnosticsJson({
        app: tr("app.title"),
        version: getAppVersionSummary().version,
        mode: connectionMode(),
        locale: currentLocale(),
      });
      const saved = await saveBytesLocally(
        `${tr("app.title").toLowerCase()}-logs.json`,
        new TextEncoder().encode(text),
        "application/json",
      );
      showToast({ title: trVars("settings.about.logsSaved", { file: saved.path }), tone: "success" });
    } catch (err) {
      reportSilentError("login.saveLogs", err);
      showToast({ title: tr("settings.about.logsSaveFailed"), tone: "error" });
    } finally {
      savingLogs.set(false);
    }
  }

  const bgBase = () => themeColor("login-bg-base", tokens().surface);
  const panelBg = () => themeColor("login-panel-bg", tokens().surfaceElevated);
  const panelBorder = () => themeColor("login-panel-border", tokens().borderDefault);
  const titleText = () => themeColor("login-title-text", tokens().textPrimary);
  const secondaryText = () => themeColor("login-secondary-text", tokens().textSecondary);
  const controlBg = () => themeColor("login-control-bg", tokens().chatInputBg);
  const controlBorder = () => themeColor("login-control-border", tokens().borderDefault);
  const controlBorderActive = () =>
    themeColor("login-control-border-active", tokens().textPrimary);
  const controlText = () => themeColor("login-control-text", tokens().textPrimary);
  const controlPlaceholder = () => themeColor("login-control-placeholder", tokens().textTertiary);
  const errorFg = () => themeColor("login-error-fg", tokens().destructive);
  const primaryBg = () => themeColor("login-primary-button-bg", tokens().accentBg);
  const primaryBorder = () => themeColor("login-primary-button-border", tokens().accentBg);
  const primaryText = () => themeColor("login-primary-button-text", tokens().accentFg);
  const disabledBtnBg = () =>
    compositeHexOver(
      themeColor("login-disabled-button-bg", "#2a2828"),
      themeColor("login-disabled-button-overlay", "#ffffffb3"),
    );
  const disabledBtnText = () => themeColor("login-disabled-button-text", "#d4d4d4");

  const hasError = () => Boolean(authError());
  const signedOutText = () => signedOutMessage(signedOutReason());
  const isFormComplete = () =>
    Boolean(loginCpUrl().trim() && loginUsername().trim() && loginPassword());

  const brand = () => computeBrandPlacement(viewportW(), viewportH());
  const panelPos = () => computePanelPlacement(viewportW(), viewportH());
  const panelW = PANEL.width * PANEL_SCALE; // 340
  const panelH = PANEL.height * PANEL_SCALE; // 250

  function designRect(dx: number, dy: number, dw: number, dh: number) {
    const { scale, translateY } = brand();
    return {
      left: viewportW() / 2 + (dx - STAGE_W / 2) * scale,
      top: viewportH() / 2 + translateY + (dy - STAGE_H / 2) * scale,
      width: dw * scale,
      height: dh * scale,
    };
  }

  function inputBorderColor(field: "url" | "user" | "pass", filled: boolean): string {
    if (hasError()) return errorFg();
    if (focusedField() === field || filled) return controlBorderActive();
    return controlBorder();
  }

  return (
    <View
      testID="login-view"
      onLayout={({ bounds }) => {
        if (bounds.size.width > 0 && bounds.size.height > 0) {
          viewportW.set(bounds.size.width);
          viewportH.set(bounds.size.height);
        }
      }}
      style={{
        position: "relative",
        flex: 1,
        overflow: "hidden",
        backgroundColor: bgBase(),
      }}
    >
      {/* Upstream LoginBrandStage (z=1): exact 1819×2098 design-canvas hero (with hero-mask.svg fade), slogan, and wordmark */}
      <View
        style={{
          position: "absolute",
          ...designRect(HERO.x, HERO.y, HERO.size, HERO.size),
          maskImage: "linear-gradient(to bottom, #000000 60.6%, #00000000 98.5%)",
        }}
      >
        <Image
          src={loginHero}
          style={{
            width: "100%",
            height: "100%",
            objectFit: "cover",
          }}
        />
      </View>
      <Image
        src={isDark() ? loginSloganDark : loginSloganLight}
        style={{
          position: "absolute",
          ...designRect(
            SLOGAN.x + computeSloganShiftX(viewportW(), brand().scale),
            SLOGAN.y,
            SLOGAN.width,
            SLOGAN.height,
          ),
          objectFit: "contain",
        }}
      />
      <Image
        src={isDark() ? loginWordmarkDark : loginWordmarkLight}
        style={{
          position: "absolute",
          ...designRect(WORDMARK.x, WORDMARK.y, WORDMARK.width, WORDMARK.height),
          objectFit: "contain",
        }}
      />

      {/* Upstream LoginStage + LoginPanel: 340×250 r18 snapped directly to wordmark bottom edge */}
      <View
        testID="login-panel-awb"
        style={{
          position: "absolute",
          left: panelPos().centerX - panelW / 2,
          top: panelPos().topY,
          width: panelW,
          height: panelH,
          borderRadius: PANEL.radius * PANEL_SCALE,
          borderWidth: 0.5,
          borderColor: panelBorder(),
          backgroundColor: panelBg(),
          overflow: "hidden",
        }}
      >
        {/* Title: design y=31, h=38, fs=32 Bold → 0.5× = top:15.5, h:19, fs:16 */}
        <Text
          style={{
            position: "absolute",
            left: 0,
            top: 15.5,
            width: panelW,
            height: 19,
            fontSize: FONT.base,
            fontWeight: "700",
            lineHeight: 19,
            color: titleText(),
            textAlign: "center",
          }}
        >
          {trVars("login.title", { appTitle: tr("app.title") })}
        </Text>

        {/* Subtitle: design (70,75) w=540 fs=20 lh=23 → 0.5× = (35, 37.5) w=270 fs=10 lh=11.5 */}
        <Text
          style={{
            position: "absolute",
            left: 35,
            top: 37.5,
            width: 270,
            fontSize: FONT["10"],
            lineHeight: 12,
            color: secondaryText(),
            textAlign: "center",
            numberOfLines: 2,
          }}
        >
          {tr("login.subtitle")}
        </Text>

        {/* Input 1: Server URL — design top=138 h=52 fs=20 → 0.5× = top:69 h:26 fs:10 */}
        <Input
          autoCorrect={false}
          testID="login-cp-url"
          value={loginCpUrl()}
          placeholder={tr("login.cpPlaceholder")}
          accessibilityLabel={tr("login.cpUrl")}
          onFocus={() => focusedField.set("url")}
          onBlur={() => {
            if (focusedField() === "url") focusedField.set(null);
          }}
          onChange={({ value }) => loginCpUrl.set(value)}
          style={{
            position: "absolute",
            left: 34.5,
            top: 68.5,
            width: 270,
            height: 26,
            paddingHorizontal: 15,
            borderRadius: 20,
            borderWidth: 0.5,
            borderColor: inputBorderColor("url", Boolean(loginCpUrl().trim())),
            backgroundColor: controlBg(),
            fontSize: FONT["10"],
            fontWeight: loginCpUrl().trim() ? "700" : "400",
            color: controlText(),
            placeholderColor: controlPlaceholder(),
            caretColor: titleText(),
          }}
        />

        {/* Input 2: Username — design top=198 h=52 → 0.5× = top:99 h:26 */}
        <Input
          autoCorrect={false}
          testID="login-username"
          value={loginUsername()}
          placeholder={tr("login.usernamePlaceholder")}
          accessibilityLabel={tr("login.username")}
          onFocus={() => focusedField.set("user")}
          onBlur={() => {
            if (focusedField() === "user") focusedField.set(null);
          }}
          onChange={({ value }) => loginUsername.set(value)}
          style={{
            position: "absolute",
            left: 34.5,
            top: 98.5,
            width: 270,
            height: 26,
            paddingHorizontal: 15,
            borderRadius: 20,
            borderWidth: 0.5,
            borderColor: inputBorderColor("user", Boolean(loginUsername().trim())),
            backgroundColor: controlBg(),
            fontSize: FONT["10"],
            fontWeight: loginUsername().trim() ? "700" : "400",
            color: controlText(),
            placeholderColor: controlPlaceholder(),
            caretColor: titleText(),
          }}
        />

        {/* Input 3: Password — design top=258 h=52 → 0.5× = top:129 h:26 */}
        <Input
          autoCorrect={false}
          testID="login-password"
          value={loginPassword()}
          masked
          placeholder={tr("login.passwordPlaceholder")}
          accessibilityLabel={tr("login.password")}
          onFocus={() => focusedField.set("pass")}
          onBlur={() => {
            if (focusedField() === "pass") focusedField.set(null);
          }}
          onChange={({ value }) => loginPassword.set(value)}
          onSubmit={() => {
            void signInReal();
          }}
          style={{
            position: "absolute",
            left: 34.5,
            top: 128.5,
            width: 270,
            height: 26,
            paddingHorizontal: 15,
            borderRadius: 20,
            borderWidth: 0.5,
            borderColor: inputBorderColor("pass", Boolean(loginPassword().trim())),
            backgroundColor: controlBg(),
            fontSize: FONT["10"],
            fontWeight: loginPassword().trim() ? "700" : "400",
            color: controlText(),
            placeholderColor: controlPlaceholder(),
            caretColor: titleText(),
          }}
        />

        {/* Primary CTA: design top=318 h=80 fs=24 Bold → 0.5× = top:159 h:40 fs:12 */}
        <Button
          testID="login-submit-btn"
          disabled={authBusy()}
          onPress={() => {
            void signInReal();
          }}
          hoverStyle={{ opacity: 0.92 }}
          style={{
            position: "absolute",
            left: 34.5,
            top: 158.5,
            width: 270,
            height: 40,
            borderRadius: 20,
            borderWidth: 0.5,
            borderColor: isFormComplete() && !authBusy() ? primaryBorder() : disabledBtnBg(),
            backgroundColor: isFormComplete() && !authBusy() ? primaryBg() : disabledBtnBg(),
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Text
            style={{
              fontSize: FONT.xs,
              fontWeight: "700",
              color: isFormComplete() && !authBusy() ? primaryText() : disabledBtnText(),
            }}
          >
            {authBusy() ? tr("login.submitting") : tr("login.submit")}
          </Text>
        </Button>

        {/* Inline centered error / signed-out / offline fallback notice (mutually exclusive at top:202, B14.1) */}
        <If when={signedOutText()}>
          {(msg) => (
            <View
              testID="login-signed-out-banner"
              style={{
                position: "absolute",
                left: 16,
                right: 16,
                top: 202,
                alignItems: "center",
              }}
            >
              <Text
                style={{
                  fontSize: FONT["10"],
                  lineHeight: 13,
                  color: themeColor("warning-fg", tokens().warning),
                  textAlign: "center",
                  numberOfLines: 2,
                }}
              >
                {msg()}
              </Text>
            </View>
          )}
        </If>

        <If when={!signedOutText() && Boolean(offlineFallbackCreds())}>
          <View
            testID="login-offline-banner"
            style={{
              position: "absolute",
              left: 16,
              right: 16,
              top: 202,
              alignItems: "center",
              gap: 4,
            }}
          >
            <Text
              style={{
                fontSize: FONT["10"],
                lineHeight: 13,
                color: secondaryText(),
                textAlign: "center",
                numberOfLines: 1,
              }}
            >
              {tr("login.offlineNotice")}
            </Text>
            <Button
              testID="login-awb-resume"
              onPress={() => void enterOfflineWithSavedSession()}
              hoverStyle={{ opacity: 0.85 }}
              style={{
                height: 22,
                paddingHorizontal: 12,
                borderRadius: RADIUS.full,
                borderWidth: 0.5,
                borderColor: controlBorderActive(),
                backgroundColor: controlBg(),
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <Text style={{ fontSize: FONT["10"], fontWeight: WEIGHT.semibold, color: titleText() }}>
                {tr("login.offlineEnter")}
              </Text>
            </Button>
          </View>
        </If>

        <If when={!signedOutText() && !offlineFallbackCreds() && Boolean(authError())}>
          <View
            testID="login-error-banner"
            style={{
              position: "absolute",
              left: 16,
              right: 16,
              top: 202,
              alignItems: "center",
              gap: 3,
            }}
          >
            <Text
              style={{
                fontSize: FONT["10"],
                lineHeight: 13,
                color: errorFg(),
                textAlign: "center",
                numberOfLines: 2,
              }}
            >
              {authError() ?? ""}
            </Text>
            <If when={isMac && isMacLocalNetworkError(authError())}>
              <Button
                testID="login-local-network-btn"
                onPress={() => {
                  void Promise.resolve(
                    openUrl("x-apple.systempreferences:com.apple.preference.security?Privacy_LocalNetwork"),
                  ).catch((err) => {
                    reportSilentError("login.openLocalNetworkSettings", err);
                    showToast({ title: tr("chat.markdownRenderer.openLinkFailed"), tone: "error" });
                  });
                }}
                style={{ paddingHorizontal: 8, paddingVertical: 2 }}
              >
                <Text
                  style={{
                    fontSize: FONT["10"],
                    color: titleText(),
                    textDecorationLine: "underline",
                  }}
                >
                  {tr("login.openLocalNetworkSettings")}
                </Text>
              </Button>
            </If>
          </View>
        </If>
      </View>

      {/* Bottom-center Logs & Feedback link (matching upstream StartupLogSupport.tsx bottom-2 h-8 footer slot) */}
      <View
        style={{
          position: "absolute",
          left: 0,
          right: 0,
          bottom: 8,
          height: 32,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Button
          testID="login-log-support-btn"
          accessibilityLabel={tr("logSupport.title")}
          onPress={() => logSupportOpen.set(true)}
          hoverStyle={{ opacity: 0.8 }}
          style={{
            height: 32,
            paddingHorizontal: SPACE["4"],
            borderRadius: RADIUS.full,
            backgroundColor: "transparent",
            alignItems: "center",
            justifyContent: "center",
          }}
        >
          <Text
            style={{
              fontSize: FONT.xs,
              fontWeight: WEIGHT.normal,
              lineHeight: 16,
              color: secondaryText(),
              textDecorationLine: "underline",
            }}
          >
            {tr("logSupport.title")}
          </Text>
        </Button>
      </View>

      <If when={logSupportOpen()}>
        <TeamDialogShell
          testID="login-log-support-dialog"
          escapeId="login-log-support-dialog"
          onClose={() => logSupportOpen.set(false)}
          cardStyle={() => ({
            width: 440,
            maxWidth: "92%",
            padding: SPACE["5"],
            gap: SPACE["4"],
          })}
        >
          <Text
            style={{
              fontSize: FONT.base,
              fontWeight: WEIGHT.semibold,
              color: paint.title(),
            }}
          >
            {tr("logSupport.title")}
          </Text>
          <View
            style={{
              flexDirection: "row",
              alignItems: "flex-start",
              justifyContent: "space-between",
              gap: SPACE["3"],
            }}
          >
            <View style={{ flex: 1, minWidth: 0, gap: SPACE["1"] }}>
              <Text
                style={{
                  fontSize: FONT["13"],
                  fontWeight: WEIGHT.medium,
                  color: paint.primary(),
                }}
              >
                {tr("settings.about.logsFileLabel")}
              </Text>
              <Text
                style={{
                  fontSize: FONT.xs,
                  lineHeight: 18,
                  color: paint.desc(),
                }}
              >
                {tr("logSupport.localFiles")}
              </Text>
            </View>
            <PillButton
              testID="login-log-save-btn"
              size="sm"
              icon="download"
              loading={savingLogs()}
              label={tr("settings.about.logsSave")}
              onPress={() => void saveLoginDiagnosticsLogs()}
            />
          </View>
          <View style={{ flexDirection: "row", justifyContent: "flex-end" }}>
            <PillButton
              testID="login-log-support-close-btn"
              size="sm"
              tone="secondary"
              label={tr("logSupport.close")}
              onPress={() => logSupportOpen.set(false)}
            />
          </View>
        </TeamDialogShell>
      </If>

      {/* Absolute 46px window drag overlay matching upstream LoginPage.awb.tsx:301-311 */}
      <View
        testID="login-drag-bar"
        desktop={WINDOW_DRAG_DESKTOP}
        style={{
          position: "absolute",
          top: 0,
          left: 0,
          right: 0,
          height: TITLE_BAR_HEIGHT,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "flex-end",
          paddingRight: isMac ? 0 : SPACE["2"],
        }}
      >
        <If when={!isMac}>
          <View desktop={WINDOW_NO_DRAG_DESKTOP}>
            <WindowControls />
          </View>
        </If>
      </View>
    </View>
  );
}
