import { FlaskConical, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import {
  Badge,
  Button,
  ConfirmDialog,
  IconButton,
  Locked,
  EmptyState,
  List,
  ListRow,
  Skeleton,
  Switch,
} from "@skoop/ui";
import { useFetched, useTasks } from "@/shared/hooks";
import { m as msg } from "@/paraglide/messages";
import { BLANK, CheckMark, type Draft, draftOf, IndexerEditor } from "./IndexerEditor";
import type { IndexerView } from "@skoop/contract";
import { indexers } from "@/api/settings";

export const IndexersTab = () => {
  const [list, setList] = useFetched(() => indexers.list());
  const [editing, setEditing] = useState<Draft & { isNew: boolean }>();
  const [busy, run] = useTasks<string>();
  const replace = (x: IndexerView) =>
    setList((l) => (l?.some((y) => y.name === x.name) ? l.map((y) => (y.name === x.name ? x : y)) : [...(l ?? []), x]));
  const toggle = (x: IndexerView) => run(x.name, () => indexers.update(x.name, { enabled: !x.enabled }), replace);
  const test = (x: IndexerView) =>
    run(
      x.name,
      () => indexers.test(x.name),
      (check) => replace({ ...x, check }),
    );
  const remove = (x: IndexerView) => {
    void run(
      x.name,
      () => indexers.remove(x.name),
      () => setList((l) => l?.filter((y) => y.name !== x.name)),
    );
  };
  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-body text-muted-foreground">{msg.ix_intro()}</p>
        <Button size="sm" icon={<Plus />} onClick={() => setEditing({ ...BLANK, isNew: true })}>
          {msg.add()}
        </Button>
      </div>
      {!list ? (
        <Skeleton className="h-24" />
      ) : list.length === 0 ? (
        <EmptyState>
          {msg.ix_empty()} <code>[indexers.custom.*]</code> {msg.table_in_config_toml()}
        </EmptyState>
      ) : (
        <List>
          {list.map((x) => (
            <ListRow
              key={x.name}
              title={
                <span className="flex items-center gap-2">
                  <span className={x.enabled ? "" : "text-muted-foreground line-through"}>{x.name}</span>
                  <Badge variant="tag">{x.spec.kind === "torznab" ? "torznab" : x.spec.format}</Badge>
                </span>
              }
              sub={x.check ? <CheckMark check={x.check} /> : <span className="font-mono">{x.spec.url}</span>}
            >
              <IconButton
                size="sm"
                label={msg.test_name({ name: x.name })}
                disabled={busy !== undefined}
                loading={busy === x.name}
                onClick={() => void test(x)}
              >
                <FlaskConical />
              </IconButton>
              {x.source === "config" ? (
                <Locked
                  tip={msg.set_in_config_toml()}
                  label={msg.name_set_in_config_toml({ name: x.name })}
                  size="sm"
                />
              ) : (
                <>
                  <IconButton
                    size="sm"
                    label={msg.edit_name({ name: x.name })}
                    onClick={() => setEditing({ ...draftOf(x), isNew: false })}
                  >
                    <Pencil className="size-4" />
                  </IconButton>
                  <ConfirmDialog
                    icon={<Trash2 />}
                    title={msg.remove_indexer_q({ name: x.name })}
                    cancel={msg.cancel()}
                    confirm={msg.remove()}
                    onConfirm={() => remove(x)}
                  >
                    <IconButton
                      size="sm"
                      className="text-muted-foreground hover:text-destructive"
                      label={msg.remove_name({ name: x.name })}
                      disabled={busy !== undefined}
                    >
                      <Trash2 className="size-4" />
                    </IconButton>
                  </ConfirmDialog>
                  <Switch
                    checked={x.enabled}
                    disabled={busy !== undefined}
                    label={msg.name_enabled({ name: x.name })}
                    onChange={() => void toggle(x)}
                  />
                </>
              )}
            </ListRow>
          ))}
        </List>
      )}
      {editing && <IndexerEditor initial={editing} onClose={() => setEditing(undefined)} onSaved={replace} />}
    </div>
  );
};
