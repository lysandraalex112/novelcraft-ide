import NovelCraft.Trace

namespace NovelCraft

/-- P13。任意合格改稿都能走通一次预览和一次明确采纳。不能用“全部拒绝”满足安全性质。 -/
theorem reachable_decision (s : State) (r : Receipt) (clean : s.review = {})
    (mode : s.ticket.mode = .rewrite) (valid : fresh s r = true) :
    run s (decisionPath r) =
    {s with review := {received := some r, viewed := some r, visible := true, approved := some r}} := by
  have stillValid (v : Review) : fresh {s with review := v} r = true := valid
  simp [decisionPath, run, step, inspect, clean, valid, stillValid, mode]

/-- 从空白审阅到实际改稿，回读成功时只发出一个局部请求。 -/
theorem reachable_edit (s : State) (r : Receipt) (clean : s.review = {})
    (mode : s.ticket.mode = .rewrite) (valid : fresh s r = true)
    (change : r.text ≠ s.ticket.base.span.quote) :
    let result := step (run s (decisionPath r)) (.commit r .verified)
    result.review.phase = .applied ∧ result.effects = editFor s r :: s.effects ∧
    result.writing.current.body = (editFor s r).replace s.writing.current.body := by
  have stillValid (v : Review) : fresh {s with review := v} r = true := valid
  rw [reachable_decision s r clean mode valid]
  simp [step, canCommit, stillValid, mode, change, issue, editFor]

/-- 同一稿件中的无关输入只要不改变本次快照，即不妨碍已确认的候选。 -/
theorem unrelated_input (s : State) (r : Receipt) (w : Writing)
    (stable : w.current = s.writing.current) :
    canCommit {s with writing := w} r = canCommit s r := by
  simp [canCommit, fresh, stable]

/-- C16。撤销是基于新稿的另一次授权。宿主先唯一定位前次插入的文本，
    重新选中它并用原文替换。已确认的局部逆操作保留两侧全文和后来续写。 -/
theorem undo_preserves_input (s : State) (undo : Receipt) (left original inserted right later : Text)
    (clean : s.review = {}) (mode : s.ticket.mode = .rewrite) (valid : fresh s undo = true)
    (location : s.writing.current.span = ⟨left.length, inserted⟩)
    (present : s.writing.current.body = left ++ inserted ++ right ++ later)
    (restore : undo.text = original) (changed : original ≠ inserted) :
    let result := step (run s (decisionPath undo)) (.commit undo .verified)
    result.review.phase = .applied ∧
    result.writing.current.body = left ++ original ++ right ++ later := by
  have current : s.writing.current = s.ticket.base := by
    simp only [fresh, Bool.and_eq_true, decide_eq_true_eq] at valid
    exact valid.1.1.1.2.1
  have diff : undo.text ≠ s.ticket.base.span.quote := by
    rw [restore, ← current, location]
    exact changed
  obtain ⟨done, _, body⟩ := reachable_edit s undo clean mode valid diff
  refine ⟨done, body.trans ?_⟩
  simp only [Edit.replace, editFor, ← current, location, present, restore]
  rw [List.append_assoc (left ++ inserted) right later,
      ← List.length_append, List.drop_left, List.append_assoc left inserted, List.take_left]
  simp only [List.append_assoc]

end NovelCraft
