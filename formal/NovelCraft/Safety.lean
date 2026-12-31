import NovelCraft.Model

namespace NovelCraft

/-- 公开规格刻画每个可发送的编辑。引用必须反查到本书本线实际获准的原文。 -/
structure Authorization (s : State) (r : Receipt) : Prop where
  active : s.review.phase = .active
  intact : s.writing.current = s.ticket.base
  inTime : s.now < s.ticket.expires
  origin : r.owner = s.writing.current.owner
  mode : s.ticket.mode = .rewrite
  receiptMode : r.mode = .rewrite
  received : s.review.received = some r
  viewed : s.review.viewed = some r
  visible : s.review.visible = true
  approved : s.review.approved = some r
  nonempty : s.writing.current.span.quote ≠ []
  bounds : s.writing.current.span.start + s.writing.current.span.quote.length ≤
    s.writing.current.body.length
  anchor : (s.writing.current.body.drop s.writing.current.span.start).take
    s.writing.current.span.quote.length = s.writing.current.span.quote
  references : ∀ k ∈ r.citations, ∃ e ∈ s.writing.current.evidence,
    e.key = k ∧ k ∈ s.writing.current.materials ∧
    e.book = r.owner.book ∧ e.branch = r.owner.branch ∧ e.excerpt ≠ []

private theorem authorized {s : State} {r : Receipt}
    (active : s.review.phase = .active) (ok : canCommit s r = true) :
    Authorization s r := by
  simp only [canCommit, fresh, Bool.and_eq_true, decide_eq_true_eq, List.all_eq_true] at ok
  obtain ⟨⟨⟨⟨⟨⟨time, intact, owner, mode, _, _, nonempty, bounds, quote⟩, _⟩,
    ev⟩, cites⟩, visible⟩, rewrite, got, viewed, approved, _⟩ := ok
  refine ⟨active, intact, time, owner.trans (congrArg Snapshot.owner intact.symm),
    rewrite, mode.trans rewrite, got, viewed, visible, approved, ?_, ?_, ?_, ?_⟩
  · rw [intact]; exact nonempty
  · rw [intact]; exact bounds
  · rw [intact]; exact quote
  · intro key member
    obtain ⟨e, present, rfl⟩ := List.mem_map.mp (cites key member)
    obtain ⟨book, branch, _, allowed, quoted⟩ := ev e present
    rw [intact, owner]
    exact ⟨e, present, rfl, allowed, book, branch, quoted⟩

theorem ticket_fixed (s : State) (event : Event) :
    (step s event).ticket = s.ticket := by
  unfold step
  split
  · cases event with
    | inspect => rfl
    | commit r o => by_cases ok : canCommit s r = true <;> simp [ok, issue]
  · rfl

/-- 完整枚举入口。包含“已经发命令但失联、正文未动”的情况。 -/
theorem effect_boundary (s : State) (event : Event) :
    ((step s event).writing = s.writing ∧ (step s event).effects = s.effects) ∨
    ∃ r o, event = .commit r o ∧ Authorization s r ∧ step s event = issue s r o := by
  by_cases openTask : s.review.phase = .active
  · cases event with
    | inspect a => left; simp [step, openTask]
    | commit r o =>
      by_cases ok : canCommit s r = true
      · exact .inr ⟨r, o, rfl, authorized openTask ok, by simp [step, openTask, ok]⟩
      · left; simp [step, openTask, ok]
  · left; simp [step, openTask]

/-- P01。即使注入任意确认和提交事件，审读、预测任务也不能改稿、改授权或排队写入。 -/
theorem read_only_trace (s : State) (events : List Event) (ro : s.ticket.mode ≠ .rewrite) :
    (run s events).writing = s.writing ∧ (run s events).effects = s.effects ∧
    (run s events).ticket = s.ticket := by
  induction events generalizing s with
  | nil => exact ⟨rfl, rfl, rfl⟩
  | cons e es ih =>
    obtain unchanged | ⟨_, _, _, auth, _⟩ := effect_boundary s e
    · have fixed := ticket_fixed s e
      obtain ⟨w, commands, t⟩ := ih (step s e) (by rw [fixed]; exact ro)
      exact ⟨w.trans unchanged.1, commands.trans unchanged.2, t.trans fixed⟩
    · exact False.elim (ro auth.mode)

/-- P01。打开、选择、收起、拒绝、撤回及迟到回执的任意组合不产生延迟写入。 -/
theorem review_only_trace (s : State) (actions : List Action) :
    (run s (actions.map Event.inspect)).writing = s.writing ∧
    (run s (actions.map Event.inspect)).effects = s.effects := by
  induction actions generalizing s with
  | nil => exact ⟨rfl, rfl⟩
  | cons a rest ih =>
    obtain unchanged | ⟨_, _, impossible, _⟩ := effect_boundary s (.inspect a)
    · have kept := ih (step s (.inspect a))
      exact ⟨kept.1.trans unchanged.1, kept.2.trans unchanged.2⟩
    · cases impossible

private theorem split_at_span (b : Snapshot)
    (anchor : (b.body.drop b.span.start).take b.span.quote.length = b.span.quote) :
    b.body = b.body.take b.span.start ++ b.span.quote ++
      b.body.drop (b.span.start + b.span.quote.length) := by
  have pieces := List.take_append_drop b.span.quote.length (b.body.drop b.span.start)
  rw [anchor, List.drop_drop] at pieces
  rw [List.append_assoc, pieces, List.take_append_drop]

/-- P02。若作者稿实际有变化，则前后码元、其他段、档案、台账、输入状态全都保留。
    位置由获准选段决定。即使同句重复，也不能挪到另一次出现的位置。 -/
theorem exact_edit (s : State) (event : Event) (changed : (step s event).writing ≠ s.writing) :
    ∃ r o left right, event = .commit r o ∧ o ≠ .lostBefore ∧ Authorization s r ∧
      List.length left = s.writing.current.span.start ∧
      s.writing.current.body = left ++ s.writing.current.span.quote ++ right ∧
      (step s event).writing =
        {s.writing with current := {s.writing.current with
          body := left ++ r.text ++ right, revision := s.writing.current.revision + 1}} ∧
      (step s event).effects =
        ⟨s.writing.current.owner, s.writing.current.span, r.text⟩ :: s.effects := by
  obtain unchanged | ⟨r, o, commit, auth, issued⟩ := effect_boundary s event
  · exact False.elim (changed unchanged.1)
  have happened : o ≠ .lostBefore := by
    intro lost
    apply changed
    rw [issued, lost]
    rfl
  let b := s.writing.current
  refine ⟨r, o, b.body.take b.span.start, b.body.drop (b.span.start + b.span.quote.length),
    commit, happened, auth, ?_, split_at_span b auth.anchor, ?_, ?_⟩
  · exact List.length_take.trans (Nat.min_eq_left
      (Nat.le_trans (Nat.le_add_right _ _) auth.bounds))
  · rw [issued]
    simp only [issue, happened, if_false, editFor, Edit.replace, ← auth.intact, b]
  · rw [issued]
    simp only [issue, editFor, ← auth.intact]

/-- P06。完成、保留、撤回、结果未知都不能被同一操作的任何后续事件重新开启。 -/
theorem terminal_trace (s : State) (events : List Event) (done : s.review.phase ≠ .active) :
    run s events = s := by
  induction events with
  | nil => rfl
  | cons e es ih => simp [run, step, done, ih]

theorem withdrawal_is_final (s : State) (events : List Event) (active : s.review.phase = .active) :
    run s (.inspect .withdraw :: events) = {s with review := {phase := .withdrawn}} := by
  simp only [run, step, active, ↓reduceIte, inspect]
  apply terminal_trace
  simp

theorem at_most_once (s : State) (event : Event) (later : List Event)
    (sent : (step s event).effects ≠ s.effects) :
    run (step s event) later = step s event := by
  obtain unchanged | ⟨_, o, _, _, issued⟩ := effect_boundary s event
  · exact False.elim (sent unchanged.2)
  apply terminal_trace
  rw [issued]
  cases o <;> simp [issue]

theorem lost_is_not_success (s : State) (r : Receipt) (o : Outcome)
    (lost : o ≠ .verified) (sent : (step s (.commit r o)).effects ≠ s.effects) :
    (step s (.commit r o)).review.phase = .unknown := by
  obtain unchanged | ⟨r', o', same, _, issued⟩ := effect_boundary s (.commit r o)
  · exact False.elim (sent unchanged.2)
  cases same
  rw [issued]
  simp [issue, lost]

end NovelCraft
