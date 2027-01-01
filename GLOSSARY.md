# Workout Tracker

Tucker's personal training log and coach, built around RP-style mesocycles. It can be shared with others, but his training comes first.

## Planning

**Mesocycle**:
A multi-week training block of repeating Meso days that ends in a Deload week, with muscle priorities that set where the volume goes.
_Avoid_: Plan, program, block (on its own)

**Meso day**:
One training day of a Mesocycle, such as "Sunday — Chest + Pull". Meso days run in order, not by calendar date.
_Avoid_: Workout day, session template

**Next meso day**:
The Meso day after the last one logged or skipped. When life gets in the way, the missed day is done on the next training day and everything after it moves back one.
_Avoid_: Today's workout (it is not tied to the calendar)

**Skip day**:
Recording that a Meso day will not be trained at all, so the Next meso day moves past it.
_Avoid_: Push, postpone (those mean doing it later, which is the default)

**Deload**:
The last week of a Mesocycle, with reduced load and sets, so fatigue drops before the next block.

**Meso goal**:
What a Mesocycle trains for: strength or hypertrophy. The progression rules and the coach both follow the goal of the current Mesocycle.
_Avoid_: Philosophy, coaching style

**Quick workout**:
A one-off lifting session outside any Mesocycle, logged set by set. It never counts as a Meso day.
_Avoid_: Template, freestyle workout

**Early deload warning**:
A suggestion to start the Deload now, shown when Check-ins and performance point to built-up fatigue. Tucker decides; the app never deloads on its own.

**Meso review**:
A short conversation with the coach after the Deload about how the Mesocycle went and what the next one should focus on. It ends in a draft of the next Mesocycle, which starts only after Tucker approves it.
_Avoid_: Recap, summary

**Priority**:
How a Mesocycle treats one muscle group: emphasize, grow, or maintain.

## Lifts and sets

**Lift**:
One movement whose history is tracked as a whole. A change of equipment (barbell, Smith machine, dumbbell) makes a different Lift.
_Avoid_: Exercise, when meaning the tracked movement

**Exercise name**:
The exact name a set was logged under. Several Exercise names can be linked to one Lift (for example "Bench Press" and "Bench Press (Medium Grip)"), and history still shows which name each session used.

**Variant note**:
A permanent note on a linked Exercise name that says how it differs from the rest of its Lift, such as "close grip, elbows tucked". Every linked name has one, and both Tucker and the coach read it.
_Avoid_: Alias, nickname

**Session note**:
A one-off note on an exercise in a single session, such as "240 was two legs", written mainly for the coach.
_Avoid_: Comment, exercise note

**Top set**:
A heavy, low-rep warm-up set before the Work sets, done to keep strength up. It can hold a record but is not counted as hypertrophy work. Top sets belong to hypertrophy Mesocycles; a strength Mesocycle has none, because its Work sets are already heavy.
_Avoid_: Heavy single, opener, warm-up (on its own)

**Work set**:
A set that counts as training volume and decides the next Target.
_Avoid_: Back-off set, working set

**Myo-rep match set**:
A work set where an activation set is followed by short-rest mini-sets at the same weight until the mini-sets match the activation set's reps (shown as e.g. "12 + 4·4·4 @ 50 lbs"). Logged and displayed as one set; does not change Targets, set counts, or progression.
_Avoid_: Cluster set, drop set, rest-pause (on its own)

**Check-in**:
The ratings given for one exercise during a session: soreness and joint pain at the start, pump and workload at the end. Check-ins decide whether that exercise gains, keeps, or loses a set next week.
_Avoid_: Feedback, survey

## Targets

**Target**:
The weight and reps suggested for a set before it is done.
_Avoid_: Guess, prediction, recommendation

**Baseline target**:
The Target from the app's own progression rules. It always exists, even offline.

**Coach adjustment**:
A change the AI coach makes to a Baseline target after reading how a session went. It always carries a Coach note and can be undone back to the Baseline target.

**Coach note**:
The coach's one-line reason for a Coach adjustment, shown on request next to the Target.
