import NovelCraft.Reachability

/- 合成轨迹。这里的汉字和标点均在基本多文种平面内，恰好对应一个 UTF-16 码元。
   通用证明中的 Text 允许任何码元列表，包括代理对。 -/
namespace NovelCraft.Example

private def units (s : String) : Text := s.toList.map (fun c => c.toNat.toUInt16)

private def owner : Owner := ⟨"book", "main", "chapters/19.md", "task", "host"⟩
private def source : Evidence := ⟨"book", "main", "lamp", 1, units "灯"⟩
private def original : Snapshot :=
  ⟨owner, ⟨4, units "灯灭了。"⟩, 1, units "灯灭了。灯灭了。", ["lamp", "new"], [source]⟩
private def candidate : Receipt := ⟨owner, .rewrite, "r1", units "灯又亮了。", ["lamp"]⟩
private def initial (mode : Mode) (b : Snapshot) : State :=
  {ticket := ⟨mode, b, 10⟩, now := 3, writing := {current := b}}
private def ready (b : Snapshot) := run (initial .rewrite b) (decisionPath candidate)
private def applyNow (s : State) := step s (.commit candidate .verified)
private def changed (b : Snapshot) :=
  let s := ready original
  applyNow {s with writing := {s.writing with current := b}}

/-- 保留审读意见、换书、过期、新增证据、失联和重放的具体见证。 -/
example :
    let note := {candidate with mode := Mode.audit}
    let result := run (initial .audit original)
      [.inspect (.arrive note), .inspect (.preview note), .inspect .keep]
    result.review.viewed = some note ∧ result.review.phase = .kept ∧
      result.effects = [] := by decide
example : (changed {original with owner := {owner with book := "other"}}).effects = [] := by decide
example : (applyNow {(ready original) with now := 10}).effects = [] := by decide
example : (changed {original with evidence := [source, {source with key := "new"}]}).effects = [] := by
  decide
example : (changed {original with evidence := [{source with revision := 2}]}).effects = [] := by
  decide
example : (applyNow (ready original)).writing.current.body = units "灯灭了。灯又亮了。" := by
  decide
example : (step (ready original) (.commit candidate .lostBefore)).writing.current.body =
    original.body := by decide
example : (step (ready original) (.commit candidate .lostAfter)).writing.current.body =
    units "灯灭了。灯又亮了。" := by decide
example : (applyNow (applyNow (ready original))).effects.length = 1 := by decide

/-- 与 beginReading 对照发出的请求。无请求为空，成功则比对起止位置和编辑后的全部码元。 -/
private def request (s : State) : List Nat :=
  match s.effects with
  | [] => []
  | [e] => [e.span.start, e.span.start + e.span.quote.length] ++
      s.writing.current.body.map UInt16.toNat
  | _ => [0]

private def undoResult (conflict : Bool) : State :=
  let done := applyNow (ready original)
  let target := {owner with operation := "undo"}
  let inverse := {candidate with owner := target, text := units "灯灭了。", version := "u1"}
  let after := {done.writing.current with
    owner := target
    span := ⟨4, candidate.text⟩
    body := done.writing.current.body ++ units "\r\n\r\n雾起。"}
  let reviewed := run (initial .rewrite after) (decisionPath inverse)
  let changedAgain := {after with body := units "灯灭了。灯碎了。\r\n\r\n雾起。"}
  let latest := if conflict then changedAgain else after
  step {reviewed with writing := {reviewed.writing with current := latest}} (.commit inverse .verified)

def casesForCore : List (String × List Nat) :=
  let s := ready original
  let later := {original with body := units "灯灭了。灯灭了。雾起。"}
  let replaced := fun r => applyNow (step s (.inspect (.arrive r)))
  [("apply", request (applyNow s)),
   ("branch", request (changed {original with owner := {owner with branch := "side"}})),
   ("range", request (changed {original with span := {original.span with start := 0}})),
   ("materials", request (changed {original with materials := []})),
   ("version", request (changed {original with revision := 2})),
   ("receipt", request (replaced {candidate with version := "r2"})),
   ("payload", request (replaced {candidate with text := units "灯碎了。"})),
   ("withdraw", request (applyNow (step s (.inspect .withdraw)))),
   ("typing", request (changed later)),
   ("reviewAgain", request (applyNow (ready later))),
   ("replay", request (applyNow (applyNow s))),
   ("undo", request (undoResult false)),
   ("undoConflict", request (undoResult true))]

end NovelCraft.Example
