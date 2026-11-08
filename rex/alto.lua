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

rex.bind("ctrl+0", "alto_home")
-- Hyper (Raycast caps lock, with shift) = cmd+ctrl+alt+shift
rex.bind("cmd+ctrl+alt+shift+1", "alto_home")
rex.bind("cmd+p", "alto_home")
rex.bind("cmd+enter", "alto_home") -- overrides the app's New Session shortcut
