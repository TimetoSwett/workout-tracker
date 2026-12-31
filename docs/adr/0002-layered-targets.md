# Targets are layered: baseline rules, then check-ins, then the coach

Every Target starts as a Baseline target from the app's own progression rules, which run offline: weight and reps go up from performance, and Check-ins add, keep, or remove a set the way RP Strength does. The AI coach may then make a Coach adjustment on top, always with a Coach note and an undo back to the baseline.

We chose layers over letting the coach set targets outright so the app still works with no signal or no API key, so a bad AI reply can never be the only plan, and so Tucker can see what the coach changed and why.
