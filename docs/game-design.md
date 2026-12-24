# Game design

**Pitch:** You are a freelance helicopter pilot in Calgary. Take calls, fly over a real city, earn money, buy better helicopters. Slightly absurd, never mean.

**Pillars**
1. *That's my city.* A Calgarian recognizes where they are without a map.
2. *The helicopter is the toy.* Flying is fun with no mission active.
3. *Systems collide.* A fire causes a traffic jam, which blocks the ambulance, which makes your call.
4. *1996 charm.* Chunky, quick, funny.

## Core loop
Call comes in → fly there → do a skilled thing (land, scoop, shout) → get paid → refuel, repair, upgrade → harder calls.

A session is 10–20 minutes. Crossing the first map takes about 2.5 minutes at top speed.

## Flight: arcade with weight
- Keyboard: `W/S` pitch, `A/D` turn, `Q/E` strafe, `Space/Shift` climb/descend, `F` use tool, `M` megaphone, `C` camera, `V` (hold) look straight down, `Tab` map, `N` next call, `1`–`9` pick from the shop at base, `0` mute, `-`/`=` quieter or louder, `Esc` pause menu. Gamepad supported.
- Releasing the controls levels the helicopter and brakes it to a hover within about 3 s. Height holds automatically.
- Weight comes from acceleration lag, banking into turns, and passengers or water making it sluggish.
- Ground effect: a soft cushion below 8 m. No torque, stall or vortex-ring simulation.
- Wind pushes gently. Gusts are stronger around towers.

Starting values (tune at the M2 fun gate):

| Value | Start |
|---|---|
| Top speed | 60 m/s |
| Time to top speed | 5 s |
| Climb / descend | 12 / 8 m/s |
| Max pitch / roll | 25° / 35° |
| Safe landing | under 3 m/s down, under 4 m/s sideways, slope under 10° |
| Hard landing | 3–7 m/s down: damage in proportion. Above 7: crash |
| Height limit | 600 m above ground |

A crash costs money and returns you to base. It never ends the career.

## First playable: three missions
Each one tests a different skill.

| Mission | Skill | Flow | Fails if |
|---|---|---|---|
| **Medevac** | Precise landing | Land within 25 m of the patient; they board; deliver to the hospital pad on the roof | Patient's health timer runs out. Rough flying drains it faster. Never needs more than one full tank |
| **Fire** | Hovering, aiming | Dip the bucket in the Bow or Elbow River; drop on the burning building | Building burns down. Fire can spread to a neighbour |
| **Traffic jam** | Low flying, comedy | Hover under 40 m above the jam and use the megaphone until cars clear | Never counts against you: the pay shrinks to 70%, then the jam clears itself after 90 s without pay |

Calls come from a director that picks place, type and time by difficulty. It uses real roads and buildings, limits active calls (1 at first, up to 3), and never places a call somewhere unreachable. Fires and patients create traffic jams nearby.

## Next two missions (M5)
| Mission | Skill | Flow | Fails if |
|---|---|---|---|
| **River rescue** | Steady hover over a moving target | Follow a raft adrift on the Bow; hover low beside it while they climb aboard; set them down on the bank | Time runs out before everyone is aboard |
| **Getaway car** | Searching, following | Find the described car in traffic; keep it in sight until police catch up | It stays out of sight too long |

## Money
- Pay = base × difficulty × time bonus. Base: medevac $1,250, fire $1,400, jam $620, rescue $560 plus $130 for each extra person, pursuit $1,250. Aim: $400–650 a minute for every kind, and the second helicopter after 40–60 minutes.
- Fuel lasts about 12 minutes; refuel and repair at base. A repair costs $10 per point (100 points in total), at most 40% of your money, and always fixes everything. A crash costs $1,300, at most half your money, so repairing is always cheaper.
- Two helicopters in the first version: **Magpie** (starter, 2 seats) and **Chinook Arch** ($15,000; faster, 4 seats, bigger bucket).
- One reputation bar unlocks harder calls. Progress saves in the browser.

## Making it Calgary
- **The Chinook:** a warm west wind that arrives under an arch of cloud, blows for two to four minutes and fades. You see further. With it you fly clearly faster, against it slower; gusts are stronger beside towers, but hovering stays easy. The radio announces it, and calls won while it blows pay 20% extra. First after 5 to 8 minutes, then every 12 to 20. Melting snow waits for a winter version.
- Landmarks to get right: Calgary Tower, The Bow, Brookfield Place, Telus Sky, Peace Bridge, Saddledome, Central Library, Prince's Island, Stampede grounds, Foothills hospital.
- Later humour: Stampede week, a runaway parade float, bobcats, geese, one endless construction site.

## After the first version (do not build yet)
Rooftop rescue with a winch · searchlight · air taxi, the airport and a second hospital (M7) · Stampede crowd control · geese hazards · night and seasons · on-foot mode · whole city · other cities.
