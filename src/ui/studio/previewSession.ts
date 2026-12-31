import type { Data, Project } from "../../domain/plan.ts";
import { normalizeStudio } from "../../domain/studioOrder.ts";
import {
  createStudioBoard,
  projectSignature,
  run,
  type Command,
  type Studio,
} from "./draft.ts";

// One immutable base, calendar and business day. Reuse only the current
// draft and last projection, never a model for every undo step.
export function createPreviewSession(
  data: Data,
  original: Project,
  day: string,
) {
  const build = createStudioBoard(data, original, day);
  let front: Studio | undefined, back: Studio | undefined;
  let proposal:
    | {
        ctx: Studio;
        command: Extract<Command, { kind: "move" }>;
        project: Project;
      }
    | undefined;
  function board(project: Project) {
    if (front?.project === project) return front;
    const view = back?.project === project ? back : build(project);
    back = front;
    front = view;
    return view;
  }
  function resolve(ctx: Studio, command: Command) {
    // Pointer-up can be in a different column than the last pointermove.
    // Commands with recorded intent (including replays) always revalidate.
    if (command.kind === "move" && !command.intent && proposal?.ctx === ctx) {
      const prev = proposal.command;
      if (
        command.start === prev.start &&
        !!command.refit === !!prev.refit &&
        command.ids.length === prev.ids.length &&
        command.ids.every((id, i) => id === prev.ids[i])
      )
        return proposal.project;
    }
    return run(ctx.data, ctx.project.id, ctx.day, command).projects.find(
      (p) => p.id === ctx.project.id,
    )!;
  }
  function preview(ctx: Studio, command: Command) {
    const project = resolve(ctx, command);
    const view = board(project);
    if (command.kind === "move" && !command.intent)
      proposal = {
        ctx,
        command: { ...command, ids: command.ids.slice() },
        project,
      };
    return view;
  }
  // Undo keeps old project objects alive. Keep full strings only for the
  // two sides of a comparison, independent of which ghost is on the board.
  type Entry = { project: Project; value: string };
  let recent: Entry | undefined, previous: Entry | undefined;
  function signature(project: Project) {
    if (recent?.project === project) return recent.value;
    const entry =
      previous?.project === project
        ? previous
        : { project, value: projectSignature(project) };
    previous = recent;
    recent = entry;
    return entry.value;
  }
  // Going back through history only needs the answer relative to this
  // session's base, including its implicit layout before the first save.
  const changes = new WeakMap<Project, boolean>();
  let initial: string | undefined;
  function changed(project: Project) {
    const known = changes.get(project);
    if (known !== undefined) return known;
    initial ??= projectSignature(original, normalizeStudio(data, original));
    const different = signature(project) !== initial;
    changes.set(project, different);
    return different;
  }
  return { board, preview, resolve, signature, changed };
}
