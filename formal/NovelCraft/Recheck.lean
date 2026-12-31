import NovelCraft.Safety

namespace NovelCraft

/-- 失效后连预览资格也不能重新取得，且手头已有的旧确认不能执行。 -/
structure Blocked (s : State) (r : Receipt) : Prop where
  arrival : step s (.inspect (.arrive r)) = s
  preview : step s (.inspect (.preview r)) = s
  approval : step s (.inspect (.approve r)) = s
  commit : ∀ o, step s (.commit r o) = s

private theorem blocked {s : State} {r : Receipt} (bad : fresh s r ≠ true) : Blocked s r := by
  have invalid := Bool.eq_false_iff.mpr bad
  constructor <;> simp [step, inspect, canCommit, invalid]

theorem expired (s : State) (r : Receipt) (late : s.ticket.expires ≤ s.now) :
    Blocked s r := by
  apply blocked
  intro ok
  simp only [fresh, Bool.and_eq_true, decide_eq_true_eq] at ok
  exact Nat.not_lt_of_ge late ok.1.1.1.1

/-- P03/P04。即使同名章内容完全相同，不同书、线、操作、执行通道也不能串用回执。 -/
theorem foreign_receipt (s : State) (r : Receipt)
    (wrong : r.owner ≠ s.ticket.base.owner ∨ r.mode ≠ s.ticket.mode) : Blocked s r := by
  apply blocked
  intro ok
  simp only [fresh, Bool.and_eq_true, decide_eq_true_eq] at ok
  obtain ⟨_, _, same, mode, _⟩ := ok.1.1.1
  exact wrong.elim (fun h => h same) (fun h => h mode)

/-- P03–P05。任一投影不同即失效。可分别取书、线、章节、操作、选段、授权材料、
    正文、版本或完整的相关证据集，也可在某个已知位置比较具体字段。 -/
theorem snapshot_drift {α : Type} (s : State) (r : Receipt) (field : Snapshot → α)
    (different : field s.writing.current ≠ field s.ticket.base) : Blocked s r := by
  apply blocked
  intro ok
  simp only [fresh, Bool.and_eq_true, decide_eq_true_eq] at ok
  exact different (congrArg field ok.1.1.1.2.1)

/-- 新证据即使从未被旧回执引用，也会使原结论失效。 -/
theorem new_evidence (s : State) (r : Receipt) (e : Evidence)
    (added : s.writing.current.evidence = s.ticket.base.evidence ++ [e]) : Blocked s r := by
  apply snapshot_drift s r (fun b => b.evidence.length)
  change s.writing.current.evidence.length ≠ s.ticket.base.evidence.length
  rw [added, List.length_append]
  exact Nat.succ_ne_self _

theorem evidence_updated (s : State) (r : Receipt) (i : Nat)
    (updated : (s.writing.current.evidence[i]?).map Evidence.revision ≠
      (s.ticket.base.evidence[i]?).map Evidence.revision) : Blocked s r :=
  snapshot_drift s r (fun b => (b.evidence[i]?).map Evidence.revision) updated

theorem unauthorized_citation (s : State) (r : Receipt) (key : String)
    (cited : key ∈ r.citations) (denied : key ∉ s.ticket.base.materials) : Blocked s r := by
  apply blocked
  intro ok
  simp only [fresh, Bool.and_eq_true, decide_eq_true_eq, List.all_eq_true] at ok
  obtain ⟨e, present, same⟩ := List.mem_map.mp (ok.2 key cited)
  apply denied
  rw [← same]
  exact (ok.1.2 e present).2.2.2.1

/-- C08。替换不抢当前预览，且任何候选都不能继承刚才的采纳。 -/
theorem replacement (s : State) (old next : Receipt)
    (active : s.review.phase = .active) (current : s.review.received = some old)
    (different : next ≠ old) (valid : fresh s next = true) :
    let newer := step s (.inspect (.arrive next))
    newer.review.received = some next ∧ newer.review.viewed = s.review.viewed ∧
    newer.review.visible = s.review.visible ∧ newer.review.approved = none ∧
    ∀ r o, step newer (.commit r o) = newer := by
  have diff : old ≠ next := Ne.symm different
  simp [step, inspect, active, valid, current, diff, canCommit]

theorem duplicate_is_inert (s : State) (r : Receipt) (same : s.review.received = some r) :
    step s (.inspect (.arrive r)) = s := by
  simp [step, inspect, same]

theorem preview_without_approval (s : State) (r : Receipt) (noneYet : s.review.approved = none) :
    ∀ c o, step (step s (.inspect (.preview r))) (.commit c o) =
      step s (.inspect (.preview r)) := by
  have unapproved : (step s (.inspect (.preview r))).review.approved = none := by
    by_cases active : s.review.phase = .active
    · simp only [step, active, ↓reduceIte, inspect]
      split <;> exact noneYet
    · simp [step, active, noneYet]
  intro c o
  generalize crossing : step s (.inspect (.preview r)) = v at *
  simp [step, canCommit, unapproved]

/-- P10。普通返回只有一个动作，保留回执、选择和书稿。 -/
theorem close_keeps_choice (s : State) (active : s.review.phase = .active) :
    step s (.inspect .close) = {s with review := {s.review with visible := false}} := by
  simp [step, active, inspect]

/-- C07/C16。给定已复核的当前边界，即使后面含续写，也只能替换已确认的码元。
    将原稿作为新建议进行局部还原时，同一结论成立。 -/
theorem keep_later_input (s : State) (event : Event) (left right later : Text)
    (atStart : left.length = s.writing.current.span.start)
    (body : s.writing.current.body = left ++ s.writing.current.span.quote ++ right ++ later)
    (changed : (step s event).writing ≠ s.writing) :
    ∃ r o, event = .commit r o ∧ Authorization s r ∧
      (step s event).writing.current.body = left ++ r.text ++ right ++ later := by
  obtain ⟨r, o, l, tail, sent, _, auth, len, before, after, _⟩ := exact_edit s event changed
  rw [List.append_assoc (left ++ _) right later] at body
  have eqn := before.symm.trans body
  have size : (l ++ s.writing.current.span.quote).length =
      (left ++ s.writing.current.span.quote).length := by simp [len, atStart]
  have start := List.append_inj_left (List.append_inj_left eqn size) (len.trans atStart.symm)
  have rest := List.append_inj_right eqn size
  exact ⟨r, o, sent, auth, by simp [after, start, rest]⟩

end NovelCraft
