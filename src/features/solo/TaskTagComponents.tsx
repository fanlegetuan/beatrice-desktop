/**
 * INPUT:  Account-scoped task tag catalog & session assignments from `src/state/taskTagsStore.ts`.
 * OUTPUT: `TaskTagBadges`, `SessionTagFilterMenu`, `TaskTagMenuSection` (max 7 quick color dots +
 *         "More tags" overflow trigger aligned with upstream `D-56`), and `TaskTagEditorPanel` (260px).
 * POS:    Solo session tag controls & context-menu tag section (`src/features/solo/`).
 */
import { Scroll, Text, View, effect, signal } from "nsh";
import { Button, Input } from "nsh/base";
import { Icon } from "../../components/Icon";
import { beatriceTooltip, showToast } from "../../components/ui";
import { tr, trVars } from "../../i18n";
import {
  TASK_TAG_COLOR_HEX,
  TASK_TAG_COLOR_ORDER,
  clearTagFilter,
  createTaskTag,
  deleteTaskTag,
  renameTaskTag,
  selectedTagFilterIds,
  tagsForSession,
  taskTags,
  toggleSessionTag,
  toggleTagFilter,
  type TaskTagColor,
} from "../../state/taskTagsStore";
import { FONT, RADIUS, SPACE, WEIGHT } from "../../theme/scale";
import { activeTheme, themeColor } from "../../theme/themeStore";

/** Upstream `TaskTagMenuSection.tsx:40`: maximum quick color dots shown inline in session context menu. */
export const MENU_TAG_LIMIT = 7;

/** Displays compact colored dots on a sidebar session row for assigned task tags. */
export function TaskTagDots(props: { sessionId: string; maxDots?: number }) {
  const tokens = () => activeTheme().tokens;
  const maxDots = props.maxDots ?? 3;
  const assigned = () => tagsForSession(props.sessionId);
  const visible = () => assigned().slice(0, maxDots);
  const overflow = () => Math.max(0, assigned().length - maxDots);

  return (
    <If when={assigned().length > 0}>
      <View
        testID={`solo-session-tags-${props.sessionId}`}
        style={{ flexDirection: "row", alignItems: "center", gap: 3, flexShrink: 0 }}
      >
        <Each of={visible()} key={(tag) => tag.id}>
          {(tag) => (
            <View
              style={{
                width: 6,
                height: 6,
                borderRadius: 3,
                backgroundColor: TASK_TAG_COLOR_HEX[tag().color],
              }}
            />
          )}
        </Each>
        <If when={overflow() > 0}>
          <Text style={{ fontSize: 10, fontWeight: "600", color: tokens().textTertiary }}>
            {`+${overflow()}`}
          </Text>
        </If>
      </View>
    </If>
  );
}

/** Renders cross-project sidebar filter pills for assigned task tags. */
export function TaskTagFilterBar() {
  const tokens = () => activeTheme().tokens;

  return (
    <If when={taskTags().length > 0}>
      <View
        testID="solo-tag-filter-bar"
        style={{
          flexDirection: "row",
          flexWrap: "wrap",
          alignItems: "center",
          gap: 4,
          paddingTop: 2,
        }}
      >
        <Each of={taskTags()} key={(tag) => tag.id}>
          {(tag) => {
            const active = () => selectedTagFilterIds().includes(tag().id);
            return (
              <Button
                testID={`solo-tag-filter-${tag().id}`}
                onPress={() => toggleTagFilter(tag().id)}
                hoverStyle={{ backgroundColor: tokens().sidebarItemHover }}
                style={{
                  height: 20,
                  paddingHorizontal: 7,
                  borderRadius: 10,
                  borderWidth: 1,
                  borderColor: active() ? tokens().accentBg : tokens().borderSubtle,
                  backgroundColor: active() ? tokens().sidebarItemActive : tokens().surfaceCard,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 4,
                }}
              >
                <View
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: 3,
                    backgroundColor: TASK_TAG_COLOR_HEX[tag().color],
                  }}
                />
                <Text
                  style={{
                    fontSize: 11,
                    fontWeight: active() ? "600" : "500",
                    color: active() ? tokens().textPrimary : tokens().textSecondary,
                  }}
                >
                  {tag().name}
                </Text>
              </Button>
            );
          }}
        </Each>
        <If when={selectedTagFilterIds().length > 0}>
          <Button
            testID="solo-tag-filter-clear"
            tooltip={beatriceTooltip(tr("tags.clearFilter"))}
            onPress={() => clearTagFilter()}
            hoverStyle={{ backgroundColor: tokens().sidebarItemHover }}
            style={{
              width: 20,
              height: 20,
              borderRadius: 10,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Icon name="x" size={11} color={tokens().textTertiary} />
          </Button>
        </If>
      </View>
    </If>
  );
}

/**
 * Upstream `TaskTagMenuSection.tsx` (D-56):
 *   - Displays a compact header ("Tags" or hovered "Add/Remove <name>") and a single horizontal row
 *     of at most `MENU_TAG_LIMIT = 7` quick color toggle dots plus a trailing "..." ("More tags") button.
 *   - Clicking a dot toggles attachment immediately without closing the menu.
 *   - Clicking "..." invokes `onOpenEditor` to open the full 260px `TaskTagEditorPanel`.
 */
export function TaskTagMenuSection(props: {
  sessionId: string;
  onOpenEditor: () => void;
}) {
  const tokens = () => activeTheme().tokens;
  const highlightedId = signal<string | null>(null);
  const catalog = () => taskTags();
  const quickTags = () => catalog().slice(0, MENU_TAG_LIMIT);
  const assignedIds = () => new Set(tagsForSession(props.sessionId).map((t) => t.id));

  const headerLabel = () => {
    const hid = highlightedId();
    if (!hid) return tr("taskTags.title");
    const tag = catalog().find((t) => t.id === hid);
    if (!tag) return tr("taskTags.title");
    return trVars(assignedIds().has(tag.id) ? "taskTags.removeLabel" : "taskTags.addLabel", {
      name: tag.name,
    });
  };

  return (
    <View
      testID="session-menu-tag-section"
      style={{
        paddingHorizontal: 8,
        paddingVertical: 4,
        gap: 4,
        maxWidth: 244,
      }}
    >
      <Text
        testID="session-menu-tag-header"
        style={{
          fontSize: FONT["11"],
          fontWeight: WEIGHT.normal,
          color: themeColor("sidebar-list-muted", tokens().textTertiary),
          numberOfLines: 1,
          textOverflow: "ellipsis",
        }}
      >
        {headerLabel()}
      </Text>
      <View
        testID="session-menu-tag-dots"
        role="group"
        accessibilityLabel={tr("taskTags.title")}
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 2,
        }}
      >
        <Each of={quickTags()} key={(tag) => tag.id}>
          {(tag) => {
            const attached = () => assignedIds().has(tag().id);
            const isHovered = () => highlightedId() === tag().id;
            const isWhite = () => tag().color === "white";
            const glyphColor = () => (isWhite() ? tokens().textPrimary : "#ffffff");
            return (
              <Button
                testID={`session-menu-tag-dot-${tag().id}`}
                accessibilityLabel={tag().name}
                accessibilityState={{ checked: attached() }}
                onMouseEnter={() => highlightedId.set(tag().id)}
                onMouseLeave={() => {
                  if (highlightedId() === tag().id) highlightedId.set(null);
                }}
                onPress={() => toggleSessionTag(props.sessionId, tag().id)}
                style={{
                  width: 24,
                  height: 26,
                  borderRadius: RADIUS.full,
                  alignItems: "center",
                  justifyContent: "center",
                  flexShrink: 0,
                }}
              >
                <View
                  style={{
                    width: isHovered() ? 18 : 16,
                    height: isHovered() ? 18 : 16,
                    borderRadius: RADIUS.full,
                    backgroundColor: TASK_TAG_COLOR_HEX[tag().color],
                    borderWidth: 1,
                    borderColor: isWhite()
                      ? themeColor("border-default", tokens().borderDefault)
                      : themeColor("cmd-palette-border", tokens().borderSubtle),
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <If
                    when={attached()}
                    else={
                      <If when={isHovered()}>
                        <Icon name="plus" size={10} strokeWidth={2.5} color={glyphColor()} />
                      </If>
                    }
                  >
                    <Icon
                      name={isHovered() ? "x" : "check"}
                      size={10}
                      strokeWidth={2.5}
                      color={glyphColor()}
                    />
                  </If>
                </View>
              </Button>
            );
          }}
        </Each>
        <Button
          testID="session-menu-tag-more"
          accessibilityLabel={tr("taskTags.more")}
          tooltip={beatriceTooltip(tr("taskTags.more"))}
          onPress={() => props.onOpenEditor()}
          hoverStyle={{ backgroundColor: themeColor("cmd-palette-item-hover", tokens().surfaceHover) }}
          style={{
            width: 24,
            height: 26,
            borderRadius: RADIUS.full,
            alignItems: "center",
            justifyContent: "center",
            flexShrink: 0,
          }}
        >
          <View
            style={{
              width: 16,
              height: 16,
              borderRadius: RADIUS.full,
              borderWidth: 1,
              borderColor: themeColor("cmd-palette-border", tokens().borderDefault),
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Icon name="more-horizontal" size={10} color={themeColor("sidebar-list-muted", tokens().textSecondary)} />
          </View>
        </Button>
      </View>
    </View>
  );
}

/**
 * Upstream `TaskTagEditor` (260px full tag catalog manager opened from `TaskTagMenuSection`'s "More tags").
 * Lists all tags (scrollable up to 280px) with attach/detach, inline rename, delete, and create+auto-attach.
 */
export function TaskTagEditorPanel(props: {
  sessionId: string;
  onDone: () => void;
}) {
  const tokens = () => activeTheme().tokens;
  const editingId = signal<string | null>(null);
  const editingName = signal("");
  const creating = signal(false);
  const newName = signal("");
  const newColor = signal<TaskTagColor>("red");
  let doneBtnRef: { focus?: () => void } | null = null;

  effect(() => {
    const timer = setTimeout(() => {
      if (!editingId() && !creating()) {
        doneBtnRef?.focus?.();
      }
    }, 0);
    return () => clearTimeout(timer);
  });

  const assignedIds = () => new Set(tagsForSession(props.sessionId).map((t) => t.id));

  function commitRename(tagId: string): void {
    const clean = editingName().trim();
    editingId.set(null);
    if (clean) renameTaskTag(tagId, clean);
  }

  function handleCreate(): void {
    const clean = newName().trim();
    if (!clean) return;
    const created = createTaskTag(clean, newColor(), props.sessionId);
    if (!created) return;
    newName.set("");
    creating.set(false);
    showToast({ id: "tag-created", title: `${tr("tags.created")}: ${created.name}`, tone: "success" });
  }

  return (
    <View
      testID="session-tag-editor-panel"
      style={{ width: "100%", gap: SPACE["1.5"] }}
      onKeyDown={(ev) => {
        if (ev.key === "Escape") {
          if (editingId()) {
            editingId.set(null);
          } else if (creating()) {
            creating.set(false);
          } else {
            props.onDone();
          }
        }
      }}
    >
      <Text
        style={{
          fontSize: FONT.xs,
          fontWeight: WEIGHT.medium,
          color: themeColor("sidebar-list-muted", tokens().textTertiary),
          paddingHorizontal: 6,
          paddingBottom: 2,
        }}
      >
        {tr("taskTags.settings")}
      </Text>

      <Scroll testID="session-tag-editor-scroll" style={{ maxHeight: 280 }}>
        <View style={{ gap: 2 }}>
          <If
            when={taskTags().length > 0}
            else={
              <View style={{ paddingHorizontal: 8, paddingVertical: 8 }}>
                <Text style={{ fontSize: FONT.xs, color: tokens().textTertiary }}>
                  {tr("taskTags.empty")}
                </Text>
              </View>
            }
          >
            <Each of={taskTags()} key={(tag) => tag.id}>
              {(tag) => {
                const attached = () => assignedIds().has(tag().id);
                const isEditing = () => editingId() === tag().id;
                return (
                  <View
                    testID={`session-tag-editor-row-${tag().id}`}
                    style={{
                      flexDirection: "row",
                      alignItems: "center",
                      gap: 6,
                      paddingHorizontal: 6,
                      paddingVertical: 4,
                      borderRadius: RADIUS.md,
                      backgroundColor: attached() ? tokens().sidebarItemActive : "transparent",
                    }}
                  >
                    <Button
                      testID={`session-tag-editor-toggle-${tag().id}`}
                      accessibilityLabel={tag().name}
                      accessibilityState={{ checked: attached() }}
                      onPress={() => toggleSessionTag(props.sessionId, tag().id)}
                      style={{
                        width: 14,
                        height: 14,
                        borderRadius: RADIUS.full,
                        backgroundColor: TASK_TAG_COLOR_HEX[tag().color],
                        borderWidth: 1,
                        borderColor: tokens().borderSubtle,
                        alignItems: "center",
                        justifyContent: "center",
                        flexShrink: 0,
                      }}
                    >
                      <If when={attached()}>
                        <Icon
                          name="check"
                          size={9}
                          strokeWidth={2.5}
                          color={tag().color === "white" ? tokens().textPrimary : "#ffffff"}
                        />
                      </If>
                    </Button>
                    <If
                      when={isEditing()}
                      else={
                        <Button
                          testID={`session-tag-editor-edit-${tag().id}`}
                          onPress={() => {
                            editingId.set(tag().id);
                            editingName.set(tag().name);
                          }}
                          style={{ flex: 1, minWidth: 0, alignItems: "flex-start" }}
                        >
                          <Text
                            style={{
                              fontSize: FONT.xs,
                              color: tokens().textPrimary,
                              numberOfLines: 1,
                              textOverflow: "ellipsis",
                            }}
                          >
                            {tag().name}
                          </Text>
                        </Button>
                      }
                    >
                      <View style={{ flex: 1, minWidth: 0 }}>
                        <Input
                          autoCorrect={false}
                          testID={`session-tag-editor-rename-input-${tag().id}`}
                          autoFocus
                          value={editingName()}
                          onChange={({ value }) => editingName.set(value)}
                          onSubmit={() => commitRename(tag().id)}
                          onBlur={() => commitRename(tag().id)}
                          style={{
                            height: 22,
                            paddingHorizontal: 6,
                            borderRadius: RADIUS.sm,
                            borderWidth: 1,
                            borderColor: tokens().chatInputBorder,
                            backgroundColor: tokens().chatInputBg,
                            fontSize: FONT.xs,
                            color: tokens().textPrimary,
                          }}
                        />
                      </View>
                    </If>
                    <Button
                      testID={`session-tag-editor-delete-${tag().id}`}
                      accessibilityLabel={tr("taskTags.delete")}
                      onPress={() => deleteTaskTag(tag().id)}
                      hoverStyle={{ backgroundColor: tokens().surfaceHover }}
                      style={{
                        width: 20,
                        height: 20,
                        borderRadius: RADIUS.sm,
                        alignItems: "center",
                        justifyContent: "center",
                        flexShrink: 0,
                      }}
                    >
                      <Icon name="trash-2" size={11} color={tokens().textTertiary} />
                    </Button>
                  </View>
                );
              }}
            </Each>
          </If>
        </View>
      </Scroll>

      <View style={{ height: 1, backgroundColor: tokens().borderSubtle, marginVertical: 2 }} />

      <If
        when={creating()}
        else={
          <Button
            testID="session-tag-editor-add-btn"
            accessibilityLabel={tr("taskTags.add")}
            onPress={() => creating.set(true)}
            hoverStyle={{ backgroundColor: tokens().surfaceHover }}
            style={{
              height: 28,
              paddingHorizontal: 8,
              borderRadius: RADIUS.md,
              flexDirection: "row",
              alignItems: "center",
              gap: 6,
            }}
          >
            <Icon name="plus" size={13} color={tokens().textSecondary} />
            <Text style={{ fontSize: FONT.xs, color: tokens().textPrimary }}>
              {tr("taskTags.add")}
            </Text>
          </Button>
        }
      >
        <View style={{ gap: 6, paddingHorizontal: 4 }}>
          <Input
            autoCorrect={false}
            testID="session-tag-editor-create-input"
            autoFocus
            value={newName()}
            placeholder={tr("taskTags.name")}
            onChange={({ value }) => newName.set(value)}
            onSubmit={() => handleCreate()}
            style={{
              paddingHorizontal: 8,
              paddingVertical: 5,
              borderRadius: RADIUS.md,
              borderWidth: 1,
              borderColor: tokens().chatInputBorder,
              backgroundColor: tokens().chatInputBg,
              fontSize: FONT.xs,
              color: tokens().textPrimary,
            }}
          />
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 4 }}>
            <Each of={TASK_TAG_COLOR_ORDER} key={(c) => c}>
              {(color) => (
                <Button
                  testID={`session-tag-editor-color-${color()}`}
                  onPress={() => newColor.set(color())}
                  style={{
                    width: 16,
                    height: 16,
                    borderRadius: RADIUS.full,
                    borderWidth: newColor() === color() ? 2 : 1,
                    borderColor: newColor() === color() ? tokens().textPrimary : tokens().borderSubtle,
                    backgroundColor: TASK_TAG_COLOR_HEX[color()],
                  }}
                />
              )}
            </Each>
          </View>
          <Button
            testID="session-tag-editor-create-submit"
            disabled={!newName().trim()}
            onPress={() => handleCreate()}
            style={{
              height: 26,
              borderRadius: RADIUS.md,
              backgroundColor: tokens().accentBg,
              opacity: newName().trim() ? 1 : 0.45,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Text style={{ fontSize: FONT.xs, fontWeight: WEIGHT.medium, color: tokens().accentFg }}>
              {tr("taskTags.create")}
            </Text>
          </Button>
        </View>
      </If>

      <Button
        ref={(el) => {
          doneBtnRef = el as { focus?: () => void } | null;
        }}
        testID="session-tag-editor-done-btn"
        accessibilityLabel={tr("taskTags.done")}
        onPress={() => props.onDone()}
        hoverStyle={{ backgroundColor: tokens().surfaceHover }}
        style={{
          height: 26,
          borderRadius: RADIUS.md,
          borderWidth: 1,
          borderColor: tokens().borderDefault,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Text style={{ fontSize: FONT.xs, color: tokens().textPrimary }}>
          {tr("taskTags.done")}
        </Text>
      </Button>
    </View>
  );
}
