import NovelCraft.Recheck

namespace NovelCraft

/-- 外部输入可以任意改正文、证据和焦点，并使时钟前进，不能伪造本地的审批记录。 -/
inductive Signal where
  | control (event : Event)
  | host (elapsed : Nat) (change : Writing → Writing)

def play (s : State) : List Signal → State
  | [] => s
  | .control e :: xs => play (step s e) xs
  | .host dt change :: xs =>
    play {s with now := s.now + dt, writing := change s.writing} xs

def authorOnly (w : Writing) : List Signal → Writing
  | [] => w
  | .control _ :: xs => authorOnly w xs
  | .host _ change :: xs => authorOnly (change w) xs

/-- P01/P06/P09。插入任意回执和审阅事件后，作者的输入、焦点和作品与删去这些
    事件时一致。即使注入提交事件，已结束的操作、只读操作仍满足同一结论。 -/
theorem quiet_interleaving (s : State) (xs : List Signal)
    (safe : s.review.phase ≠ .active ∨ s.ticket.mode ≠ .rewrite ∨
      ∀ r o, Signal.control (.commit r o) ∉ xs) :
    (play s xs).writing = authorOnly s.writing xs ∧ (play s xs).effects = s.effects ∧
      (play s xs).ticket = s.ticket := by
  induction xs generalizing s with
  | nil => exact ⟨rfl, rfl, rfl⟩
  | cons x xs ih =>
    have tail : s.review.phase ≠ .active ∨ s.ticket.mode ≠ .rewrite ∨
        ∀ r o, Signal.control (.commit r o) ∉ xs := by
      rcases safe with done | ro | noCommit
      · exact .inl done
      · exact .inr (.inl ro)
      · exact .inr (.inr fun r o member => noCommit r o (.tail x member))
    cases x with
    | host dt change =>
      exact ih {s with now := s.now + dt, writing := change s.writing} tail
    | control e =>
      obtain unchanged | ⟨r, o, rfl, auth, _⟩ := effect_boundary s e
      · have frozen := ticket_fixed s e
        have next : (step s e).review.phase ≠ .active ∨ (step s e).ticket.mode ≠ .rewrite ∨
            ∀ r o, Signal.control (.commit r o) ∉ xs := by
          rw [frozen]
          rcases tail with done | other
          · left; simp [step, done]
          · exact .inr other
        obtain ⟨writing, effects, ticket⟩ := ih (step s e) next
        rw [unchanged.1] at writing
        exact ⟨writing, effects.trans unchanged.2, ticket.trans frozen⟩
      · exfalso
        rcases safe with done | ro | noCommit
        · exact done auth.active
        · exact ro auth.mode
        · exact noCommit r o (.head _)

theorem no_replay_after_typing (s : State) (event : Event) (later : List Signal)
    (sent : (step s event).effects ≠ s.effects) :
    let next := step s event
    (play next later).effects = next.effects ∧
    (play next later).writing = authorOnly next.writing later := by
  have done : (step s event).review.phase ≠ .active := by
    obtain unchanged | ⟨_, o, _, _, issued⟩ := effect_boundary s event
    · exact False.elim (sent unchanged.2)
    rw [issued]
    cases o <;> simp [issue]
  obtain ⟨writing, effects, _⟩ := quiet_interleaving (step s event) later (.inl done)
  exact ⟨effects, writing⟩

def controlEvents : List Signal → List Event
  | [] => []
  | .control e :: xs => e :: controlEvents xs
  | .host _ _ :: xs => controlEvents xs

def decisionPath (r : Receipt) : List Event :=
  [.inspect (.arrive r), .inspect (.preview r), .inspect (.approve r)]

/-- 只靠记录中三个布尔量不能说明作者真的做过选择。用有序子序列追溯事件来源。 -/
private structure Prior (history : List Event) (v : Review) : Prop where
  arrival : ∀ r, v.received = some r → [Event.inspect (.arrive r)].Sublist history
  preview : ∀ r, v.viewed = some r →
    [Event.inspect (.arrive r), .inspect (.preview r)].Sublist history
  approval : ∀ r, v.approved = some r → (decisionPath r).Sublist history

private theorem Prior.mono {h h' : List Event} {v : Review}
    (p : Prior h v) (more : h.Sublist h') : Prior h' v :=
  ⟨fun r got => (p.arrival r got).trans more,
   fun r saw => (p.preview r saw).trans more,
   fun r ok => (p.approval r ok).trans more⟩

private theorem prior_step (s : State) (event : Event) (history : List Event)
    (p : Prior history s.review) : Prior (history ++ [event]) (step s event).review := by
  have keep := p.mono (List.sublist_append_left history [event])
  by_cases active : s.review.phase = .active
  · cases event with
    | commit r o =>
      simp only [step, active, ↓reduceIte]
      split
      · constructor <;> simp [issue]
      · exact keep
    | inspect a =>
      cases a with
      | close =>
        simp only [step, active, ↓reduceIte, inspect]
        exact ⟨keep.arrival, keep.preview, keep.approval⟩
      | keep =>
        simp only [step, active, ↓reduceIte, inspect]
        exact ⟨keep.arrival, keep.preview, by simp⟩
      | withdraw =>
        simp only [step, active, ↓reduceIte, inspect]
        constructor <;> simp
      | arrive r =>
        simp only [step, active, ↓reduceIte, inspect]
        split
        · refine ⟨?_, keep.preview, by simp⟩
          intro c eq
          cases eq
          exact List.sublist_append_right history _
        · exact keep
      | preview r =>
        simp only [step, active, ↓reduceIte, inspect]
        split
        · rename_i valid
          simp only [Bool.and_eq_true, decide_eq_true_eq] at valid
          refine ⟨keep.arrival, ?_, keep.approval⟩
          intro c eq
          cases eq
          exact (p.arrival r valid.2).append_right [.inspect (.preview r)]
        · exact keep
      | approve r =>
        simp only [step, active, ↓reduceIte, inspect]
        split
        · rename_i valid
          simp only [Bool.and_eq_true, decide_eq_true_eq] at valid
          refine ⟨keep.arrival, keep.preview, ?_⟩
          intro c eq
          cases eq
          exact (p.preview r valid.2.2.2).append_right [.inspect (.approve r)]
        · exact keep
  · simpa [step, active] using keep

private theorem prior_play (s : State) (history : List Event) (xs : List Signal)
    (p : Prior history s.review) :
    Prior (history ++ controlEvents xs) (play s xs).review := by
  induction xs generalizing s history with
  | nil => simpa [controlEvents, play] using p
  | cons x xs ih =>
    cases x with
    | host dt change =>
      exact ih {s with now := s.now + dt, writing := change s.writing} history p
    | control e =>
      have advanced := ih (step s e) (history ++ [e]) (prior_step s e history p)
      simpa [controlEvents, play] using advanced

/-- P02/P11。空白审阅开始的任意交错历史，若发出请求，则同一回执此前必有
    严格按次序到达、预览、明确采纳三步，并且提交当下的授权仍有效。 -/
theorem requires_decision_history (s : State) (xs : List Signal) (event : Event)
    (clean : s.review = {}) (sent : (step (play s xs) event).effects ≠ (play s xs).effects) :
    ∃ r o, event = .commit r o ∧ (decisionPath r).Sublist (controlEvents xs) ∧
      Authorization (play s xs) r := by
  have initial : Prior [] s.review := by rw [clean]; constructor <;> simp
  have prior := prior_play s [] xs initial
  obtain unchanged | ⟨r, o, cmd, auth, _⟩ := effect_boundary (play s xs) event
  · exact False.elim (sent unchanged.2)
  exact ⟨r, o, cmd, prior.approval r auth.approved, auth⟩

end NovelCraft
