/- 墨枢 A1。一次宿主操作、一处作者授权的原文。正文偏移以 UTF-16 码元计。
   没有 I/O。effects 记录已发出的请求，结果失联时不能凭它推断正文已经改变。 -/
namespace NovelCraft

abbrev Text := List UInt16

structure Owner where
  book : String
  branch : String
  chapter : String
  operation : String
  channel : String
  deriving DecidableEq

structure Span where
  start : Nat
  quote : Text
  deriving DecidableEq

structure Evidence where
  book : String
  branch : String
  key : String
  revision : Nat
  excerpt : Text
  deriving DecidableEq

/-- 宿主按本次权限重新投影。evidence 包括新出现的相关证据，不能只取旧回执引用的条目。 -/
structure Snapshot where
  owner : Owner
  span : Span
  revision : Nat
  body : Text
  materials : List String
  evidence : List Evidence
  deriving DecidableEq

inductive Mode where
  | audit | predict | rewrite
  deriving DecidableEq

structure Ticket where
  mode : Mode
  base : Snapshot
  expires : Nat

/-- 归属和回执版本由宿主绑定。执行方只提供正文建议或意见及引文编号。 -/
structure Receipt where
  owner : Owner
  mode : Mode
  version : String
  text : Text
  citations : List String
  deriving DecidableEq

structure Writing where
  current : Snapshot
  otherChapters : List Text := []
  cards : List Text := []
  ledger : List Text := []
  focus : String := ""
  composition : Text := []
  selection : Nat × Nat := (0, 0)

inductive Phase where
  | active | kept | withdrawn | applied | unknown
  deriving DecidableEq

structure Review where
  phase : Phase := .active
  received : Option Receipt := none
  viewed : Option Receipt := none
  approved : Option Receipt := none
  visible : Bool := false

structure Edit where
  owner : Owner
  span : Span
  insert : Text
  deriving DecidableEq

structure State where
  ticket : Ticket
  now : Nat
  writing : Writing
  review : Review := {}
  effects : List Edit := []

inductive Action where
  | arrive (r : Receipt)
  | preview (r : Receipt)
  | approve (r : Receipt)
  | close
  | keep
  | withdraw

/-- 核对通过后的一次宿主调用。失联可能发生在改动之前或之后。 -/
inductive Outcome where
  | verified | lostBefore | lostAfter
  deriving DecidableEq

inductive Event where
  | inspect (a : Action)
  | commit (r : Receipt) (outcome : Outcome)

/-- 接收、预览和提交共用。对照的是宿主当前读数与冻结快照。 -/
def fresh (s : State) (r : Receipt) : Bool :=
  let b := s.ticket.base
  decide (s.now < s.ticket.expires ∧ s.writing.current = b ∧
    r.owner = b.owner ∧ r.mode = s.ticket.mode ∧ r.version ≠ "" ∧ r.text ≠ [] ∧
    b.span.quote ≠ [] ∧ b.span.start + b.span.quote.length ≤ b.body.length ∧
    (b.body.drop b.span.start).take b.span.quote.length = b.span.quote) &&
  decide (b.owner.book ≠ "" ∧ b.owner.branch ≠ "" ∧ b.owner.chapter ≠ "" ∧
    b.owner.operation ≠ "" ∧ b.owner.channel ≠ "" ∧ (b.evidence.map Evidence.key).Nodup) &&
  b.evidence.all (fun e => decide (e.book = b.owner.book ∧ e.branch = b.owner.branch ∧
    e.key ≠ "" ∧ e.key ∈ b.materials ∧ e.excerpt ≠ [])) &&
  r.citations.all (fun key => decide (key ∈ b.evidence.map Evidence.key))

def inspect (s : State) (a : Action) : Review :=
  let v := s.review
  match a with
  | .arrive r =>
    if fresh s r && decide (v.received ≠ some r) then
      {v with received := some r, approved := none}
    else v
  | .preview r =>
    if fresh s r && decide (v.received = some r) then
      {v with viewed := some r, visible := true}
    else v
  | .approve r =>
    if fresh s r && v.visible && decide (s.ticket.mode = .rewrite ∧
        v.received = some r ∧ v.viewed = some r) then
      {v with approved := some r}
    else v
  | .close => {v with visible := false}
  | .keep => {v with phase := .kept, visible := false, approved := none}
  | .withdraw => {phase := .withdrawn}

def canCommit (s : State) (r : Receipt) : Bool :=
  fresh s r && s.review.visible &&
  decide (s.ticket.mode = .rewrite ∧ s.review.received = some r ∧
    s.review.viewed = some r ∧ s.review.approved = some r ∧
    r.text ≠ s.ticket.base.span.quote)

/-- 宿主从本次选段生成唯一编辑。回包不能指定位置。 -/
def editFor (s : State) (r : Receipt) : Edit :=
  ⟨s.ticket.base.owner, s.ticket.base.span, r.text⟩

def Edit.replace (e : Edit) (body : Text) : Text :=
  body.take e.span.start ++ e.insert ++ body.drop (e.span.start + e.span.quote.length)

def issue (s : State) (r : Receipt) (outcome : Outcome) : State :=
  let edit := editFor s r
  let b := s.writing.current
  let changed := {b with body := edit.replace b.body, revision := b.revision + 1}
  let writing := if outcome = .lostBefore then s.writing else {s.writing with current := changed}
  let phase := if outcome = .verified then Phase.applied else Phase.unknown
  {s with writing, effects := edit :: s.effects, review := {phase}}

def step (s : State) (e : Event) : State :=
  if s.review.phase = .active then
    match e with
    | .inspect a => {s with review := inspect s a}
    | .commit r o => if canCommit s r then issue s r o else s
  else s

def run (s : State) : List Event → State
  | [] => s
  | e :: es => run (step s e) es

end NovelCraft
