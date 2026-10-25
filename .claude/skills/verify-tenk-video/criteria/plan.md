# plan: does each shot do what its plan says?

**What:**
- **plan-fidelity:** each shot shows its planned subject, action and setting.
- **mood:** the presenter's expression and energy match the shot's `delivery`, or the presenter's default voice when the shot has none.

**How:** the vision review grades each shot from 3 frames (at 15%, 50% and 85% of the shot) against `shotlist.json`.

**Pass:** "calm, deadpan" shows a calm face; "screams through the set" shows screaming.

**Fail:** the wrong action, the wrong setting, or the wrong mood. The known case is tv-test01 v1 shot 2: planned calm, rendered screaming.

**Gotchas:** this grades against the plan. When the plan itself is wrong (a bad script), the fix is the shot list, then re-render that shot.
