-- alto: Rex integration. Loaded from init.lua with require("alto").
-- ctrl+0 or hyper+1 jumps back to the alto command center from any session.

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

rex.bind("cmd+t", "alto_new_tab")
rex.bind("ctrl+0", "alto_home")
-- Hyper (Raycast caps lock, with shift) = cmd+ctrl+alt+shift
rex.bind("cmd+ctrl+alt+shift+1", "alto_home")
rex.bind("cmd+p", "alto_home")
rex.bind("cmd+enter", "alto_home") -- overrides the app's New Session shortcut
