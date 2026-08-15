# The prompt

This is the **entire** human specification for this project, sent as a single
message. Everything in `src/` came out of that one instruction plus a handful of
short follow-ups (listed at the bottom).

---

> I want you to build a Spyro-style game that is utterly perfect, visually
> beautiful, with every single thing done at AAA quality—from the dragon
> character and flying physics to the environments, enemies, collectibles and
> anything you could think of.
>
> The little dragon (and all characters in general) must be well animated. You
> can freely use good quality models and animations taken from online sources.
>
> The core system must be fully procedural: every time the player restarts, the
> entire level changes completely (the path, environment, enemies, elements,
> collectibles—literally everything). The player still has to finish the
> mission, but the world is brand new each run.
>
> Fan out sub-agents and have sub-agents tackle each one individually so that
> the game is utterly perfect. You should /loop on each item and have a separate
> sub-agent check it visually to ensure it looks triple A. That separate
> sub-agent should be a really harsh critic, and if it doesn't look triple A, it
> should keep going.
>
> Don't stop until each sub-agent is utterly wowed with the quality when
> compared with the actual classic Spyro games and modern high-quality 3D
> platformers. It should literally compare them side by side blind and say which
> one looks better. Do this in clean, modern Three.js. /loop until it's utterly
> perfect. Fan out sub-agents and ultracode.

---

## Follow-ups

Only three, and only one of them was about the game itself:

1. *"Watch out for the WASD commands, they're always inverted, make sure the
   directions are right."* — and they were inverted. See
   [the fix](#the-one-bug-the-human-caught) below.
2. *"Retry"* (twice) — after the usage limit killed the sub-agents mid-flight.
3. A request to publish the repo, which produced this file and the README.

## The one bug the human caught

`Controller._desiredDir` built the strafe axis as:

```js
_right.crossVectors(_fwd, UP).normalize().multiplyScalar(-1);
```

`cross(forward, up)` already yields world-right in a Y-up right-handed system.
The `multiplyScalar(-1)` flipped it, so **A and D were swapped**. Glide banking
had the same sign error — the dragon rolled *away* from the turn.

Both are fixed, and both are now locked behind
[`tools/controls.mjs`](tools/controls.mjs), which asserts that each key moves the
player the direction the player expects, measured against the camera basis:

```
key  expected                        m/s    fwd     right   verdict
W    forward (away from camera)      8.38   8.375       0   OK
S    backward (toward camera)        8.37  -8.368   0.011   OK
D    right (screen right)            8.37  -0.878   8.324   OK
A    left (screen left)              8.34  -2.286  -8.017   OK
glide D  yawDelta -1.427 (want < 0)  roll 0.504 (want > 0)  OK
glide A  yawDelta  1.383 (want > 0)  roll -0.479 (want < 0) OK
mouse right  rigYawDelta -0.528 (want < 0)                  OK
```

It is the kind of bug that is instantly obvious to a human holding a key and
completely invisible in a screenshot — which is exactly why the model shipped it
and a person caught it in ten seconds.
