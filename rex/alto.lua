-- alto: Rex integration. Loaded from init.lua with require("alto").
-- ctrl+0 jumps back to the alto command center from any session; "homeKeys" in alto's config adds more.

local function find_alto()
  local list = rex.call("session.list")
  for _, s in ipairs((list and list.sessions) or {}) do
    local view = rex.call("session.view", { session_id = s.session_id })
    for _, w in ipairs((view and view.windows) or {}) do
      for _, layer in ipairs(w.layers or {}) do
        for _, b in ipairs(layer.blocks or {}) do
          if b.label == "alto" then
            return s.session_id, w.window_id, b.block_id
          end
        end
      end
    end
  end
end

rex.action{
  name = "alto_home",
  title = "Alto: Command Center",
  category = "Alto",
  keywords = "alto linear issues home command center",
  run = function(ctx, args)
    local session_id, window_id, block_id = find_alto()
    if not session_id then
      rex.log("warn", "alto isn't running; start it with `alto`")
      return
    end
    rex.call("session.focus_block", { session_id = session_id, block_id = block_id })
    rex.client.queue("session.select", { session_id = session_id, window_id = window_id })
  end,
}

-- Repo for a session label (case-insensitive), from alto's config.json.
local function repo_for_session(label)
  local home = os.getenv("HOME") or ""
  local config_dir = os.getenv("XDG_CONFIG_HOME") or (home .. "/.config")
  local f = io.open(config_dir .. "/alto/config.json", "r")
  if not f then return nil end
  local ok, config = pcall(rex.json.decode, f:read("*a"))
  f:close()
  if not ok or type(config) ~= "table" then return nil end
  for _, p in ipairs(config.projects or {}) do
    if type(p.session) == "string" and p.session:lower() == label:lower() then
      return (p.repo:gsub("^~/", home .. "/"))
    end
  end
end

local function session_label(session_id)
  local list = rex.call("session.list")
  for _, s in ipairs((list and list.sessions) or {}) do
    if s.session_id == session_id then return s.label end
  end
end

-- New tab in a project's session starts in the project's repo. Other sessions get the app's normal new tab.
rex.action{
  name = "alto_new_tab",
  title = "Alto: New Tab in Project Folder",
  category = "Alto",
  keywords = "alto new tab project folder repo",
  run = function(ctx, args)
    local label = ctx.session_id and session_label(ctx.session_id)
    local repo = label and repo_for_session(label)
    if repo then
      local r, err = rex.call("session.new_window", {
        session_id = ctx.session_id,
        layout = { block = { flavor = "com.superlogical.terminal.shell", options = { cwd = repo } } },
      })
      if r then
        rex.client.queue("session.select", { session_id = ctx.session_id, window_id = r.window_id })
        return
      end
      rex.log("warn", "alto_new_tab: " .. tostring(err))
    end
    rex.client.queue("client.tab.new", {})
  end,
}

-- Issue shortcuts for the focused agent pane. alto labels each agent pane with its issue ID and records
-- the worktree and issue URL in ~/.local/state/alto/state.json.

local function read_json(path)
  local f = io.open(path, "r")
  if not f then return nil end
  local ok, data = pcall(rex.json.decode, f:read("*a"))
  f:close()
  return ok and type(data) == "table" and data or nil
end

local function state_file()
  local home = os.getenv("HOME") or ""
  return (os.getenv("XDG_STATE_HOME") or (home .. "/.local/state")) .. "/alto/state.json"
end

-- A block's label and the window it's in.
local function find_block(session_id, block_id)
  local view = rex.call("session.view", { session_id = session_id })
  for _, w in ipairs((view and view.windows) or {}) do
    for _, layer in ipairs(w.layers or {}) do
      for _, b in ipairs(layer.blocks or {}) do
        if b.block_id == block_id then return b.label, w.window_id end
      end
    end
  end
end

-- The launch record for the focused pane: by its issue-ID label, else by block ID.
local function focused_launch(ctx)
  if not (ctx.session_id and ctx.block_id) then return nil end
  local launches = ((read_json(state_file()) or {}).launches) or {}
  local label, window_id = find_block(ctx.session_id, ctx.block_id)
  if label and launches[label] then return launches[label], launches, window_id end
  for _, l in pairs(launches) do
    if l.blockId == ctx.block_id then return l, launches, window_id end
  end
end

local function sh_quote(s) return "'" .. (s:gsub("'", "'\\''")) .. "'" end

-- Rex Lua has no os.execute or io.popen; rex.exec runs an argv and waits.
local uname = rex.exec{ "uname" }
local IS_MAC = uname and uname.ok and uname.stdout:match("^Darwin") ~= nil

-- Rex's server and the shells it starts don't get the PATH your shell rc sets, so add where alto, gh and the rest are
-- usually installed: Homebrew on macOS; Linuxbrew, mise and ~/.local/bin elsewhere.
local TOOL_PATH = IS_MAC and "PATH=/opt/homebrew/bin:/usr/local/bin:$PATH; "
  or 'PATH="$HOME/.local/bin:$HOME/.local/share/mise/shims:/home/linuxbrew/.linuxbrew/bin:/usr/local/bin:$PATH"; '

-- Off macOS the browser is on the computer showing Rex, which can be another one: `rex open` sends links there. The
-- action's shell has no pane to pick the app by, so name the app the key was pressed in.
local function open_env(ctx)
  if IS_MAC then return "" end
  local from_app = ctx.client_id and (ctx.origin == "key" or ctx.origin == "palette")
  return (from_app and "REX_CLIENT=" .. sh_quote(ctx.client_id) .. " " or "") .. "BROWSER=rex-open "
end
local function open_cmd(ctx) return IS_MAC and "open" or open_env(ctx) .. "rex open" end

-- Runs a shell command in the background so a slow `gh` doesn't block the action.
local function spawn(cmd)
  rex.exec{ "/bin/sh", "-c", TOOL_PATH .. "(" .. cmd .. ") >/dev/null 2>&1 &" }
end

local function which(program)
  local r = rex.exec{ "/bin/sh", "-c", TOOL_PATH .. "command -v " .. program }
  local path = r and r.ok and r.stdout:match("^[^\n]+")
  return path ~= "" and path or nil
end

-- Runs fn(launch, launches) for the focused agent pane, or warns when it isn't one.
local function with_launch(name, fn)
  return function(ctx, args)
    local l, launches, window_id = focused_launch(ctx)
    if not l then
      rex.log("warn", name .. ": this pane isn't an alto agent")
      return
    end
    fn(l, launches, ctx, window_id)
  end
end

-- Older launch records have no URL; borrow the workspace from one that does.
local function issue_url(l, launches)
  if l.url then return l.url end
  for _, other in pairs(launches) do
    local prefix = other.url and other.url:match("^(https://linear%.app/[^/]+/issue/)")
    if prefix then return prefix .. l.issue end
  end
end

rex.action{
  name = "alto_issue_open",
  title = "Alto: Open Issue in Linear",
  category = "Alto",
  keywords = "alto linear issue open",
  run = with_launch("alto_issue_open", function(l, launches, ctx)
    local url = issue_url(l, launches)
    if not url then return rex.log("warn", "alto_issue_open: no URL recorded for " .. l.issue) end
    spawn(open_cmd(ctx) .. " " .. sh_quote(url))
  end),
}

local function read_config()
  local home = os.getenv("HOME") or ""
  return read_json((os.getenv("XDG_CONFIG_HOME") or (home .. "/.config")) .. "/alto/config.json") or {}
end

-- terminal-browser in a split right of the agent, opening the URL a shell snippet sets in $url ($1 = worktree).
-- The snippet runs in the pane, so a slow lookup doesn't hold up the split. zoom maximizes the split (Rex's zoom
-- toggles it back); the zoomBrowser setting picks the default. terminal-browser's ctrl+g sends a picked element to the agent pane in the same tab.
local BROWSER_SCRIPT = [[
export PATH="$HOME/.local/bin:$PATH"
fail() { [ -n "$1" ] && printf '%s\n' "$1"; printf '\npress enter to close'; read -r _; exit 0; }
command -v terminal-browser >/dev/null || fail "terminal-browser isn't installed (brew install terminal-browser)"
]]

-- terminal-browser starts once the pane has a real cell size: until then Rex gives it 80x24 with 8x16 cells, and
-- terminal-browser scales page zoom by the cell-size change when the real size lands (200%+ on Retina), then keeps
-- that zoom for the site. Same wait as browserArgv in src/rex.ts.
local WAIT_FOR_CLIENT = [[
rex="${REX_BIN_DIR:+$REX_BIN_DIR/}rex"; while "$rex" block call size 2>/dev/null | grep -q '"cell_width_px":8,"cell_height_px":16'; do sleep 0.2; done
]]

local function browser_split(name, label, find_url, l, ctx, zoom)
  local r, err = rex.call("session.new_split", {
    session_id = ctx.session_id,
    anchor_id = ctx.block_id,
    direction = "horizontal",
    side = "after",
    focus = true,
    layout = { block = { flavor = "com.superlogical.terminal.shell", label = label, options = {
      cwd = l.worktree,
      command = { "/bin/sh", "-c", TOOL_PATH .. BROWSER_SCRIPT .. find_url .. '\n' .. WAIT_FOR_CLIENT .. 'exec terminal-browser open "$url"\n', "sh", l.worktree },
    } } },
  })
  if err then return rex.log("warn", name .. ": " .. tostring(err)) end
  local block_id = r and r.block_ids and r.block_ids[1]
  if zoom and block_id then rex.call("session.zoom_block", { session_id = ctx.session_id, block_id = block_id, zoom = true }) end
end

-- The PR (else the branch) on GitHub, as Linear's review page once Linear has synced the PR.
local PR_URL = [[
url=$(gh pr view --json url -q .url 2>/dev/null || gh browse --no-browser --branch "$(git branch --show-current)")
[ -n "$url" ] || fail "No PR or branch on GitHub."
review=$(alto review-url "$url" 2>/dev/null) && [ -n "$review" ] && url=$review
]]

-- The branch's PR, or the branch on GitHub when there's no PR yet. With prTarget "terminal", in a terminal-browser
-- split to the right of the agent pane (Linear's review page when synced); otherwise on GitHub in the system browser.
rex.action{
  name = "alto_issue_pr",
  title = "Alto: Open Issue's PR",
  category = "Alto",
  keywords = "alto pull request pr github terminal browser",
  run = with_launch("alto_issue_pr", function(l, _, ctx)
    local config = read_config()
    if config.prTarget == "terminal" then return browser_split("alto_issue_pr", "pr", PR_URL, l, ctx, config.zoomBrowser) end
    spawn("cd " .. sh_quote(l.worktree) .. " && (" .. open_env(ctx) .. "gh pr view --web || " .. open_env(ctx) .. "gh browse --branch \"$(git branch --show-current)\")")
  end),
}

-- The PR in a terminal-browser split whatever prTarget is, the other way from zoomBrowser: maximized when splits
-- normally open beside the agent, and beside it when they normally open maximized.
rex.action{
  name = "alto_issue_pr_flip",
  title = "Alto: Open Issue's PR (Other Split Mode)",
  category = "Alto",
  keywords = "alto pull request pr github terminal browser zoom maximize split",
  run = with_launch("alto_issue_pr_flip", function(l, _, ctx)
    browser_split("alto_issue_pr_flip", "pr", PR_URL, l, ctx, not read_config().zoomBrowser)
  end),
}

-- A block running program (with args) in the agent's worktree; quitting the program closes it. nil when it isn't installed.
local function program_layout(program, worktree, args)
  local path = which(program)
  if not path then return nil end
  local command = { path }
  for _, a in ipairs(args or {}) do command[#command + 1] = a end
  return { block = { flavor = "com.superlogical.terminal.shell", label = program, options = { cwd = worktree, command = command } } }
end

local function split_right(name, ctx, layout)
  local _, err = rex.call("session.new_split", {
    session_id = ctx.session_id,
    anchor_id = ctx.block_id,
    direction = "horizontal",
    side = "after",
    focus = true,
    layout = layout,
  })
  if err then rex.log("warn", name .. ": " .. tostring(err)) end
end

-- The "editor" setting, else Finder on macOS. Elsewhere there's no Finder, and the desktop can be another computer
-- than the worktree's, so nvim opens in a split beside the agent.
rex.action{
  name = "alto_issue_worktree",
  title = "Alto: Open Issue's Worktree in Editor",
  category = "Alto",
  keywords = "alto worktree editor cursor finder nvim",
  run = with_launch("alto_issue_worktree", function(l, _, ctx)
    local editor = read_config().editor
    if editor or IS_MAC then return spawn((editor or "open") .. " " .. sh_quote(l.worktree)) end
    local layout = program_layout("nvim", l.worktree, { "." })
    if not layout then return rex.log("warn", "alto_issue_worktree: set \"editor\" in alto's config, or install nvim") end
    split_right("alto_issue_worktree", ctx, layout)
  end),
}

local LAZYGIT_MISSING = ": lazygit isn't installed (brew install lazygit)"

-- lazygit in a split to the right of the agent pane.
rex.action{
  name = "alto_issue_lazygit",
  title = "Alto: lazygit in Issue's Worktree",
  category = "Alto",
  keywords = "alto lazygit git diff commit split",
  run = with_launch("alto_issue_lazygit", function(l, _, ctx)
    local layout = program_layout("lazygit", l.worktree)
    if not layout then return rex.log("warn", "alto_issue_lazygit" .. LAZYGIT_MISSING) end
    split_right("alto_issue_lazygit", ctx, layout)
  end),
}

-- lazygit in a floating layer over the agent's tab.
rex.action{
  name = "alto_issue_lazygit_float",
  title = "Alto: lazygit in Issue's Worktree (Floating)",
  category = "Alto",
  keywords = "alto lazygit git diff commit float popup",
  run = with_launch("alto_issue_lazygit_float", function(l, _, ctx, window_id)
    local layout = program_layout("lazygit", l.worktree)
    if not layout then return rex.log("warn", "alto_issue_lazygit_float" .. LAZYGIT_MISSING) end
    -- window_id is required: without it the layer goes nowhere when the action has no active window.
    local _, err = rex.call("session.new_layer", {
      session_id = ctx.session_id,
      window_id = window_id,
      bounds = { 0.04, 0.04, 0.92, 0.92 },
      focus = true,
      layout = layout,
    })
    if err then rex.log("warn", "alto_issue_lazygit_float: " .. tostring(err)) end
  end),
}

-- The worktree's running preview (linctl or portless, via `alto preview`).
rex.action{
  name = "alto_issue_preview",
  title = "Alto: Open Worktree Preview Beside Agent",
  category = "Alto",
  keywords = "alto preview portless browser dev server localhost split",
  run = with_launch("alto_issue_preview", function(l, _, ctx)
    browser_split("alto_issue_preview", "preview", 'url=$(alto preview "$1") || fail # alto preview already said why', l, ctx,
      read_config().zoomBrowser)
  end),
}

-- Shows the branch's PR and merges it after a y/N. Squash when the repo allows it, else merge, else rebase.
-- Deletes the remote branch itself: `gh pr merge --delete-branch` checks out main, which fails in a worktree.
-- The local branch and worktree are left to alto's cleanup.
local MERGE_SCRIPT = [[
cd "$1" || exit 1
done_() { printf '\n%s\n\npress enter to close' "$1"; read -r _; exit 0; }
pr=$(gh pr view --json number,title,state,url,mergeStateStatus -q '"#\(.number) \(.title)\n\(.url)\n\(.state) · \(.mergeStateStatus)"' 2>&1) || done_ "No PR for this branch. $pr"
printf '%s\n\n' "$pr"
case "$pr" in *"OPEN ·"*) ;; *) done_ "PR isn't open." ;; esac
case "$pr" in *"· DIRTY") done_ "PR has merge conflicts. Merge or rebase onto its base first." ;; esac
method=$(gh repo view --json squashMergeAllowed,mergeCommitAllowed,rebaseMergeAllowed \
  -q 'if .squashMergeAllowed then "squash" elif .mergeCommitAllowed then "merge" else "rebase" end')
printf 'Merge (%s)? [y/N] ' "$method"; read -r answer
case "$answer" in y|Y) ;; *) done_ "Not merged." ;; esac
gh pr merge "--$method" || done_ "Merge failed."
branch=$(git branch --show-current)
[ "$(gh repo view --json deleteBranchOnMerge -q .deleteBranchOnMerge)" = true ] \
  || gh api -X DELETE "repos/{owner}/{repo}/git/refs/heads/$branch" >/dev/null 2>&1 \
  || echo "Couldn't delete the remote branch."
done_ "Merged."
]]

-- For an issue whose work lands locally ("land": "local"): `alto merge` asks y/N, rebases the branch onto the local
-- default branch and marks the issue Done. Waits for enter so the result stays on screen.
local LAND_SCRIPT = [[
export PATH="$HOME/.local/bin:$PATH"
alto merge "$1"
printf '\npress enter to close'; read -r _
]]

-- In the captain's tab: the issue whose PR is open beside the chat, and the tab. `alto review` labels that split
-- "PR · <issue>" (REVIEW_PANE in src/reviews.ts).
local function reviewed_issue(ctx)
  if not (ctx.session_id and ctx.block_id) then return nil end
  local view = rex.call("session.view", { session_id = ctx.session_id })
  for _, w in ipairs((view and view.windows) or {}) do
    local here, issue = false, nil
    for _, layer in ipairs(w.layers or {}) do
      for _, b in ipairs(layer.blocks or {}) do
        here = here or b.block_id == ctx.block_id
        issue = issue or (b.label or ""):match("^PR · (.+)$")
      end
    end
    if here then return issue, w.window_id end
  end
end

-- For the PR open beside the captain: `alto merge-review` shows it, asks y/N, merges it and opens the next ready one in
-- its place. Waits for enter only when it didn't merge or something failed.
local REVIEW_MERGE_SCRIPT = [[
export PATH="$HOME/.local/bin:$PATH"
alto merge-review && sleep 2 || { printf '\npress enter to close'; read -r _; }
]]

local function merge_popup(ctx, window_id, cwd, command)
  local _, err = rex.call("session.new_layer", {
    session_id = ctx.session_id,
    window_id = window_id,
    bounds = { 0.2, 0.3, 0.6, 0.4 },
    focus = true,
    layout = { block = { flavor = "com.superlogical.terminal.shell", label = "merge", options = {
      cwd = cwd,
      command = command,
    } } },
  })
  if err then rex.log("warn", "alto_issue_merge: " .. tostring(err)) end
end

local merge_agent = with_launch("alto_issue_merge", function(l, _, ctx, window_id)
  merge_popup(ctx, window_id, l.worktree, l.land == "local" and { "/bin/sh", "-c", TOOL_PATH .. LAND_SCRIPT, "sh", l.issue }
    or { "/bin/sh", "-c", TOOL_PATH .. MERGE_SCRIPT, "sh", l.worktree })
end)

rex.action{
  name = "alto_issue_merge",
  title = "Alto: Merge Issue's PR",
  category = "Alto",
  keywords = "alto merge pull request pr github land rebase captain review",
  run = function(ctx, args)
    local issue, window_id = reviewed_issue(ctx)
    if not issue then return merge_agent(ctx, args) end
    merge_popup(ctx, window_id, os.getenv("HOME"), { "/bin/sh", "-c", TOOL_PATH .. REVIEW_MERGE_SCRIPT })
  end,
}

-- Close and clean up, like X in alto: `alto close` asks y/N in a popup, closes the agent and every pane in its
-- worktree, then removes the worktree. The popup starts in $HOME, outside the worktree, so it outlives the panes
-- it closes; the tab goes when it exits. It waits for enter only when something failed.
local CLOSE_SCRIPT = [[
export PATH="$HOME/.local/bin:$PATH"
alto close "$1" "$2" && sleep 1 || { printf '\npress enter to close'; read -r _; }
]]

rex.action{
  name = "alto_issue_close",
  title = "Alto: Close Issue and Remove Worktree",
  category = "Alto",
  keywords = "alto close clean up remove worktree",
  run = with_launch("alto_issue_close", function(l, _, ctx, window_id)
    local _, err = rex.call("session.new_layer", {
      session_id = ctx.session_id,
      window_id = window_id,
      bounds = { 0.2, 0.35, 0.6, 0.3 },
      focus = true,
      layout = { block = { flavor = "com.superlogical.terminal.shell", label = "close", options = {
        cwd = os.getenv("HOME"),
        command = { "/bin/sh", "-c", TOOL_PATH .. CLOSE_SCRIPT, "sh", l.issue, ctx.block_id },
      } } },
    })
    if err then rex.log("warn", "alto_issue_close: " .. tostring(err)) end
  end),
}

-- In the captain's tab: jumps to the agent whose PR is open beside the chat.
rex.action{
  name = "alto_review_agent",
  title = "Alto: Go to Reviewed PR's Agent",
  category = "Alto",
  keywords = "alto captain review pr agent tab jump",
  run = function(ctx, args)
    local issue = reviewed_issue(ctx)
    if not issue then return rex.log("warn", "alto_review_agent: no PR review is open in this tab") end
    local l = ((read_json(state_file()) or {}).launches or {})[issue]
    local window_id
    if l then
      -- A client can view and focus only in sessions it's attached to.
      if not rex.call("session.view", { session_id = l.sessionId }) then rex.call("session.attach", { session_id = l.sessionId }) end
      local _
      _, window_id = find_block(l.sessionId, l.blockId)
    end
    if not window_id then return rex.log("warn", "alto_review_agent: " .. issue .. " has no open agent") end
    rex.call("session.focus_block", { session_id = l.sessionId, block_id = l.blockId })
    rex.client.queue("session.select", { session_id = l.sessionId, window_id = window_id })
  end,
}

local KEYS = {
  { "cmd+shift+m", "alto_issue_merge" },
  { "cmd+shift+x", "alto_issue_close" },
  { "cmd+shift+i", "alto_issue_open" },
  { "cmd+shift+r", "alto_issue_pr" },
  { "cmd+shift+alt+r", "alto_issue_pr_flip" },
  { "cmd+shift+e", "alto_issue_worktree" },
  { "cmd+shift+l", "alto_issue_lazygit" },
  { "cmd+shift+alt+l", "alto_issue_lazygit_float" },
  { "cmd+shift+b", "alto_issue_preview" },
  { "cmd+shift+o", "alto_review_agent" },
  { "cmd+t", "alto_new_tab" },
}
for _, k in ipairs(KEYS) do
  rex.bind(k[1], k[2])
  -- Linux desktops keep Super (cmd) for the window manager (omarchy has Super+T, Super+Shift+M, …) and Rex's Linux
  -- app uses ctrl+shift, so the same keys also work with ctrl+alt there. Keep in sync with rexKey in src/keys.ts.
  if not IS_MAC then
    local key = k[1]:gsub("^cmd%+shift%+alt%+", "ctrl+alt+shift+"):gsub("^cmd%+shift%+", "ctrl+alt+"):gsub("^cmd%+", "ctrl+alt+")
    rex.bind(key, k[2])
  end
end
rex.bind("ctrl+0", "alto_home")
-- Opt-in extra keys for alto_home, e.g. "homeKeys": ["cmd+p", "cmd+ctrl+alt+shift+1"] (hyper+1). They can replace Rex's own
-- shortcuts (cmd+enter is Split Best Fit), and not everyone has Hyper, so none are bound by default. Read at load: run `rex config reload` after a change.
for _, key in ipairs(read_config().homeKeys or {}) do
  if type(key) == "string" then rex.bind(key, "alto_home") end
end
