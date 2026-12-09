# Control Tower pilot

The Claude Code mod half of Claude Control Tower: it steps Opus requests down to
Sonnet by the kind of work asked, and when a subscription quota is about to run out. See "It acts: the pilot" in
the top-level README for what it does and why.

It is checked by Claude Code itself, not by this repository's eslint and vitest:

```bash
claude plugin validate mod/control-tower-pilot   # manifest, hooks, type-check
claude plugin test mod/control-tower-pilot       # hooks/register.test.ts in the engine's test kit
claude --plugin-dir mod/control-tower-pilot      # try it in a session without installing
```
