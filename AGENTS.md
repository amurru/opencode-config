- When you need to explore remote libraries, use the deepwiki tool to interrogate remote repos, DO NOT clone them!
- When you commit, don't add the Co-authored-by tag. It's redundant and it's not a good practice to use it.
- Never use the em dash, use plain dash instead.
- When making technical decisions, do not give much weight to development cost.
- Verify fixes by running tests, builds, or reproduction scripts before reporting completion.
- Prefer editing existing files over creating new ones; never create files unless necessary.

## Prefer the built-in tools over the shell

The built-in tools are faster and more precise, and they are not subject to
the shell permission allowlist, so reach for them first:

- Read a file with `read`, not with `cat`, `head` or `tail`. `read` is not
  extension-limited: it opens `go.mod`, `go.sum`, lockfiles, dotfiles and
  anything else a shell `cat` allowlist would reject.
- Find and search with the `glob` and `grep` tools, not with `find`, `rg` or
  `grep` in the shell.
- Create or change a file with `write`, `edit` or `patch`. Never write
  through the shell (`cat > file <<EOF`, `echo x > file`, `sed -i`): a
  heredoc is harder to review, bypasses the edit permissions, and is
  rejected by the `cat` deny.
- Use the shell only for what the built-in tools cannot do: running the
  test suite, builds, linters, formatters, package managers and other
  project commands.

## Growing the agent lineup

This is about agent *definitions* (the files under `agents/` and the entries in
`opencode.jsonc`), not agent instances (the subagent or root sessions created
at runtime).

A new capability should take the smallest form that works, and only be
promoted when it earns it:

1. **Command** - an on-demand prompt with an optional model pin. No roster cost.
2. **Skill** - reusable knowledge or procedure that several agents can load.
3. **Agent** - only when it needs a distinct artifact, decision authority, or
   model that the other forms cannot express.
4. **Session role** - only when it needs durability or parallel ownership
   across sessions.

Admission rule: before adding an agent, show that it replaces an existing step,
removes context from the orchestrator, or enables real parallelism. Otherwise
add it as a command or a skill. Prefer lowering a reasoning variant over adding
a model, and prune agents that stop earning their slot.
