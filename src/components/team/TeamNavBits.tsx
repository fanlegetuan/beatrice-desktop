/**
 * Shared Team navigation & inbox primitives matching upstream:
 *   - `features/team/NavBits.tsx` (`TeamUnreadBadge`)
 *   - `features/team/inbox/EmptyState.tsx` (`TeamEmptyState`, `TeamNoMatches`)
 *   - `features/team/components/listRow.ts` (`TeamAvatarBadge`)
 */
import { Image, Text, View, linkedSignal, type JSX } from "nsh";
import { Button } from "nsh/base";
import { Icon, type IconName } from "../Icon";
import { tr } from "../../i18n";
import { activeSpaceId } from "../../state/appStore";
import { resolveActorAvatar } from "../../team/spaceCatalog";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor, withWallpaperGlass } from "../../theme/themeStore";
import { resolveEmployeeAvatarSrc } from "../avatar/employeeAvatars";
import { formatUnreadCount, TEAM_UNREAD_BADGE_MAX, TEAM_UNREAD_BADGE_SIZE } from "../../state/models/teamShellModel";

/**
 * Upstream `NavBits.tsx:35-60`: solid 18px pill unread badge (`accent-cta-bg-pure` / `accent-pure-cta-fg`);
 * when placed inside an active nav row, `inverted` flips to `sidebar-item-active-foreground` bg + `sidebar-item-active` fg.
 */
export function TeamUnreadBadge(props: {
  count: number;
  inverted?: boolean;
  max?: number;
  compact?: boolean;
  testID?: string;
}) {
  const tokens = () => activeTheme().tokens;
  const label = () => formatUnreadCount(props.count, props.max ?? TEAM_UNREAD_BADGE_MAX);
  const size = () => (props.compact ? 14 : TEAM_UNREAD_BADGE_SIZE);

  return (
    <If when={Boolean(label())}>
      <View
        testID={props.testID}
        style={{
          height: size(),
          minWidth: size(),
          paddingHorizontal: props.compact ? SPACE["1"] : SPACE["1.5"],
          borderRadius: RADIUS.full,
          backgroundColor: props.inverted
            ? themeColor("sidebar-item-active-foreground", tokens().sidebarItemActiveFg)
            : themeColor("accent-cta-bg-pure", tokens().accentBg),
          alignItems: "center",
          justifyContent: "center",
          flexShrink: 0,
        }}
      >
        <Text
          style={{
            fontSize: props.compact ? FONT["10"] : FONT["11"],
            fontWeight: WEIGHT.semibold,
            lineHeight: size(),
            color: props.inverted
              ? themeColor("sidebar-item-active", tokens().sidebarItemActive)
              : themeColor("accent-pure-cta-fg", tokens().accentFg),
          }}
        >
          {label()}
        </Text>
      </View>
    </If>
  );
}

/**
 * Compact avatar badge for Team actors (member/employee/system) and spaces.
 * Sizes match upstream `listRow.ts:15,35-38`: `sm` (18px), `md` (24px), `lg` (32px).
 */
export function TeamAvatarBadge(props: {
  name: string;
  avatar?: string | null;
  /** Whose it is: without `avatar` that of the member or employee with this id in the open space. */
  id?: string | null;
  kind?: "space" | "member" | "employee" | "squad" | "system";
  /** Or its side in pixels. */
  size?: "sm" | "md" | "lg" | "xl" | number;
}) {
  const tokens = () => activeTheme().tokens;
  const px = () =>
    typeof props.size === "number" ? props.size : props.size === "sm" ? 20 : props.size === "md" ? 24 : props.size === "xl" ? 52 : 32;
  const fontSize = () =>
    typeof props.size === "number"
      ? Math.round(props.size * 0.4)
      : props.size === "sm"
      ? FONT["11"]
      : props.size === "md"
        ? FONT["11"]
        : props.size === "xl"
          ? FONT.lg
          : FONT["13"];
  // Upstream `components/avatar/Avatar.tsx:27-29` (ADR-0024): rounded square (22% of side), no bg behind photos.
  const radius = () => Math.round(px() * 0.22);
  const initial = () => {
    const clean = (props.name || "?").trim();
    return clean ? clean.slice(0, 1).toUpperCase() : "?";
  };
  const avatar = () => props.avatar ?? (props.id && (props.kind === "employee" || props.kind === "member") ? resolveActorAvatar(activeSpaceId(), props.kind, props.id) : null);
  const imgBroken = linkedSignal(() => {
    void avatar();
    return false;
  });
  const avatarImgSrc = () => {
    if (imgBroken()) return undefined;
    if (props.kind === "employee") {
      return resolveEmployeeAvatarSrc(avatar(), props.name, false);
    }
    const raw = (avatar() ?? "").trim();
    if (raw.startsWith("data:image/") || raw.startsWith("https://") || raw.startsWith("http://")) {
      return raw;
    }
    return undefined;
  };
  const showAvatarImg = () => Boolean(avatarImgSrc());
  /** Spaces and squads may have a sign or up to two letters for a picture. */
  const sign = () => {
    const raw = (props.avatar ?? "").trim();
    return (props.kind === "space" || props.kind === "squad") && raw && !/^(data:|https?:)/.test(raw) && Array.from(raw).length <= 8 ? raw : "";
  };

  return (
    <View
      style={{
        width: px(),
        height: px(),
        borderRadius: radius(),
        backgroundColor: showAvatarImg() ? "transparent" : themeColor("surface-chip", tokens().surfaceChip),
        alignItems: "center",
        justifyContent: "center",
        overflow: "hidden",
        flexShrink: 0,
      }}
    >
      <If
        when={showAvatarImg()}
        else={
          <Text
            style={{
              fontSize: sign() ? Math.round(px() * 0.55) : fontSize(),
              fontWeight: WEIGHT.medium,
              color: themeColor("text-secondary", tokens().textSecondary),
            }}
          >
            {sign() || initial()}
          </Text>
        }
      >
        <Image
          src={avatarImgSrc()}
          onError={() => imgBroken.set(true)}
          style={{ width: px(), height: px(), borderRadius: radius(), objectFit: "cover" }}
        />
      </If>
    </View>
  );
}

/**
 * Upstream `features/team/inbox/EmptyState.tsx:16-50` (`M6:team/InboxEmptyState`):
 * Centered circular icon (`64px` full / `48px` compact) + title + optional hint + action slot.
 */
export function TeamEmptyState(props: {
  icon: IconName;
  title: string;
  hint?: string;
  action?: JSX.Element;
  compact?: boolean;
  testID?: string;
}) {
  const tokens = () => activeTheme().tokens;
  const circleSize = () => (props.compact ? 48 : 64);
  const iconSize = () => (props.compact ? 22 : 28);
  const baseId = () => props.testID ?? "team-empty-state";

  return (
    <View
      testID={baseId()}
      style={{
        flex: props.compact ? undefined : 1,
        minHeight: props.compact ? undefined : 240,
        paddingHorizontal: SPACE["6"],
        paddingVertical: props.compact ? 40 : 48,
        alignItems: "center",
        justifyContent: "center",
        gap: SPACE["3"],
      }}
    >
      <View
        testID={`${baseId()}-circle`}
        style={{
          width: circleSize(),
          height: circleSize(),
          borderRadius: RADIUS.full,
          backgroundColor: withWallpaperGlass(themeColor("chat-input-chip-bg", tokens().surfaceElevated)),
          alignItems: "center",
          justifyContent: "center",
          flexShrink: 0,
        }}
      >
        <Icon
          name={props.icon}
          size={iconSize()}
          strokeWidth={1.5}
          color={themeColor("cmd-palette-item-meta", tokens().textTertiary)}
        />
      </View>
      <Text
        testID={`${baseId()}-title`}
        style={{
          fontSize: FONT.base,
          lineHeight: 24,
          fontWeight: WEIGHT.medium,
          color: themeColor("msg-assistant-text", tokens().textPrimary),
          textAlign: "center",
        }}
      >
        {props.title}
      </Text>
      <If when={Boolean(props.hint)}>
        <Text
          style={{
            maxWidth: 384,
            fontSize: FONT["13"],
            lineHeight: 19,
            color: themeColor("cmd-palette-item-meta", tokens().textTertiary),
            textAlign: "center",
          }}
        >
          {props.hint ?? ""}
        </Text>
      </If>
      <If when={Boolean(props.action)}>
        <View style={{ marginTop: SPACE["1"], flexDirection: "row", alignItems: "center", gap: SPACE["2"] }}>
          {props.action}
        </View>
      </If>
    </View>
  );
}

/**
 * Upstream `features/team/inbox/EmptyState.tsx:56-92` (`NoMatches`):
 * Shown when filters/search hide all rows — offers only a Clear button, never Create.
 */
export function TeamNoMatches(props: {
  title: string;
  hint?: string;
  onReset?: () => void;
  hasFilters?: boolean;
  hasSearch?: boolean;
  resetTestID?: string;
  testID?: string;
}) {
  const tokens = () => activeTheme().tokens;
  const narrowed = () => Boolean(props.hasFilters || props.hasSearch);
  const resetLabel = () => {
    if (props.hasFilters && props.hasSearch) return tr("team.list.clearFiltersAndSearch");
    if (props.hasSearch) return tr("team.list.clearSearch");
    return tr("team.list.clearFilters");
  };

  return (
    <TeamEmptyState
      testID={props.testID ?? "team-no-matches"}
      compact
      icon="search-x"
      title={props.title}
      hint={props.hint}
      action={
        props.onReset && narrowed() ? (
          <Button
            testID={props.resetTestID ?? "team-no-matches-reset"}
            onPress={() => props.onReset?.()}
            hoverStyle={{ backgroundColor: themeColor("surface-hover", tokens().surfaceHover) }}
            style={{
              height: 28,
              paddingHorizontal: SPACE["2.5"],
              borderRadius: RADIUS.md,
              borderWidth: 1,
              borderColor: themeColor("border-default", tokens().borderDefault),
              backgroundColor: themeColor("surface-elevated", tokens().surfaceElevated),
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Text
              style={{
                fontSize: FONT.xs,
                fontWeight: WEIGHT.medium,
                color: themeColor("text-primary", tokens().textPrimary),
              }}
            >
              {resetLabel()}
            </Text>
          </Button>
        ) : undefined
      }
    />
  );
}

/** Shared load-failed banner with retry button for Team directory pages (`LoadStates.tsx:LoadFailed`). */
export function TeamLoadErrorBanner(props: { error: string | null; onRetry?: () => void; testID?: string }) {
  const tokens = () => activeTheme().tokens;
  return (
    <If when={Boolean(props.error)}>
      <View
        testID={props.testID}
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          paddingHorizontal: SPACE["3"],
          paddingVertical: SPACE["2"],
          borderRadius: RADIUS.lg,
          borderWidth: 1,
          borderColor: themeColor("error-border", tokens().destructive),
          backgroundColor: themeColor("error-bg", tokens().surfaceElevated),
          gap: SPACE["2"],
        }}
      >
        <Text style={{ fontSize: FONT.xs, color: themeColor("error-fg", tokens().destructive), flex: 1 }}>
          {props.error ?? ""}
        </Text>
        <If when={Boolean(props.onRetry)}>
          <Button
            onPress={() => props.onRetry?.()}
            style={{
              paddingHorizontal: SPACE["2"],
              paddingVertical: SPACE["1"],
              borderRadius: RADIUS.md,
              borderWidth: 1,
              borderColor: themeColor("border-default", tokens().borderDefault),
            }}
          >
            <Text style={{ fontSize: FONT.xs, color: themeColor("text-primary", tokens().textPrimary) }}>
              {tr("team.inbox.list.retry")}
            </Text>
          </Button>
        </If>
      </View>
    </If>
  );
}

