# Changelog

All notable changes to this project are documented here.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and
this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

While the version is below 1.0, the `@cct/plugin-sdk` contract may change in a
minor release. It will be noted here explicitly when it does.

## [Unreleased]

## [0.4.0] - 2026-12-09

### Added

- The pilot now **reads each prompt for the kind of work it asks for** and picks
  the model accordingly: plain text work goes to Sonnet at low effort, ordinary
  work to Sonnet, careful work (debugging, architecture, security, maths,
  migrations, audits, long briefs, commands that start open-ended work) keeps your
  model. A local, rule-based reader in French and English: no extra model call.
  Quick to go up, slow to go down (two easy prompts in a row), and a bare "ok" or
  "continue" inherits the level of the work it answers.
  `/tower-pilot routing off|on` switches it alone.

### Changed

- The quota is now a safety net on top of the task reading, not the only signal.
  `/tower-pilot` reports what it read, the quota, and what the next request will do.

## [0.3.0] - 2026-12-09

### Added

- **The pilot**: an optional Claude Code mod (`mod/control-tower-pilot`, installed
  with `/plugin install control-tower-pilot@claude-control-tower`) that acts on
  the quota instead of only advising. Before each model request it reads the
  rate-limit windows and sends Opus requests to Sonnet when a window is at 80% or
  on course to run dry before it resets, at low effort from 95%, and back to
  your model when the window has room again. One decision per turn, hysteresis,
  never a step up. `/tower-pilot`, `/tower-pilot off`, `/tower-pilot on`.
- A `quota-pace` rule warns before a window fills: when, at the pace so far, it
  would run dry before it resets (`5h quota runs dry in 1h, before its reset in
  4h`). Silent in the first tenth of a window, where one request is noise.

### Changed

- `cost-velocity` is silent on a subscription. The dollar figure is what the
  tokens would cost on the API, not what a flat plan bills, and the advice sent
  subscribers after a number that costs them nothing. Quota rules cover them.

- An `account` segment opens the identity line with the Claude account the
  session is signed in with (the part of the email before the at sign by default,
  never the full address nor the display name, which one person's accounts share), read
  from Claude Code's config file and following `CLAUDE_CONFIG_DIR`. Labels per
  email or organization go under `accounts` in the config.

## [0.2.2] - 2026-11-27

### Fixed

- `cct --version` reported 0.1.0. A test now ties it to the package version.

### Added

- Each GitHub release carries the packed CLI, so the tower installs with
  `npm install -g https://github.com/koffih/claude-control-tower/releases/latest/download/claude-control-tower.tgz`
  without the npm registry.

## [0.2.1] - 2026-11-27

### Fixed

- The memory segment and rule no longer run on macOS, where `os.freemem()`
  leaves out reclaimable memory and raised a false critical alarm on a healthy
  machine. Linux and Windows are unchanged.

## [0.2.0] - 2026-11-27

### Added

- **Machine memory.** A `memory` segment on the health row shows the RAM still
  available on the host (`▤ 13G free`), with the swap figure once it is half
  full. A new `memory-pressure` rule warns when available RAM drops below 15%
  or swap passes 90%, and turns critical below 7% of RAM, or when swap passes
  97% with RAM already low. Thresholds live under `thresholds.memory`.

## [0.1.0] - 2026-08-04

The first release.

### Added

- **Status line** with four rows — identity, session health, development
  activity, and a single line of advice.
- **Health engine** with ten built-in rules covering context pressure and
  velocity, cache efficiency, the 5-hour and 7-day rate limits, uncommitted
  work, merge conflicts, in-progress git operations, detached HEAD, and cost
  velocity. Each produces one imperative recommendation rather than a number.
- **Responsive layout** that fits the line to `COLUMNS` by shedding its least
  important segments, and truncates rather than wrapping as a last resort.
- **Three glyph tiers** — Nerd Font, Unicode and ASCII — and three themes.
  `NO_COLOR` is honoured, including for OSC 8 hyperlinks.
- **Plugin SDK** with a registry that contains a failing segment rather than
  letting it blank the status line. The four default plugins are built against
  the same public contract.
- **`cct init`** which configures Claude Code after backing up `settings.json`
  and asking for confirmation.
- **`cct doctor`** which diagnoses the installation, times a render against the
  budget, and states a remedy for anything it finds.
- **`cct status --demo`** which renders healthy, pressured and critical
  scenarios from fixed data.
- Rate limit gauges, sourced from the `rate_limits` field Claude Code provides
  to Claude.ai subscribers.

[Unreleased]: https://github.com/koffih/claude-control-tower/compare/v0.2.2...HEAD
[0.2.2]: https://github.com/koffih/claude-control-tower/compare/v0.2.1...v0.2.2
[0.2.1]: https://github.com/koffih/claude-control-tower/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/koffih/claude-control-tower/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/koffih/claude-control-tower/releases/tag/v0.1.0
