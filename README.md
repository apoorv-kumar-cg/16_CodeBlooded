# 16_CodeBlooded
Hack Manthan

# SurgiFlow 🏥⚡
**Smart Operation Theatre (OT) Triage & Dynamic Patient Flow System**

SurgiFlow replaces rigid, First-In-First-Out (FIFO) hospital surgery schedules with a real-time, self-healing scheduling engine. Built to manage **3 Operating Theatres (`OT-1`, `OT-2`, `OT-3`)**, it dynamically reshuffles queues when emergencies arrive or surgeries overrun, gives families realistic rolling time windows, and prevents patients from fasting all day only to face last-minute cancellations.

---

## 🎯 Problem Statement
Hospitals operate with limited Operating Theatres and tightly packed daily schedules. When a sudden Level-1 emergency arrives or a routine operation runs longer than planned:
1. **Who gets postponed?** Simple FIFO queues often cancel patients who have already fasted for 10+ hours.
2. **When is my turn?** Rigid timestamps (e.g., *"11:00 AM"*) break down immediately, leaving families anxious without updates.
3. **When is a delay going to cancel a surgery?** Without early warnings, staff prep and sedate patients who cannot mathematically finish before the shift ends.

---

## 🧠 How SurgiFlow Works (The 3 Core Engines)

### 1. Dynamic Triage & Postponement Engine
Whenever an emergency arrives or an active surgery overruns by **> 20%**, SurgiFlow calculates a **Weighted Priority Score ($P_i$)** for every waiting patient:

$$P_i = (5.0 \times U_i) + (2.5 \times F_i) + (2.0 \times R_i) - (1.5 \times O_i)$$

* **$U_i$ (Clinical Urgency):** Level-1 Emergency (`10`) > Time-Sensitive Cancer/Cardiac (`7`) > Routine/Elective (`3`).
* **$F_i$ (Fasting & Prep Cost):** Already prepped/sedated (`10`) > Fasting >10 hrs (`7`) > Waiting in lounge (`2`).
* **$R_i$ (Reschedule History):** Previously postponed patients receive an automatic `+20` fairness boost so they are never bumped twice.
* **$O_i$ (Overrun Risk):** Penalizes long procedures that risk spilling past shift cutoff when room slack is low.

### 2. Probabilistic Rolling Time Window
Instead of fragile exact timestamps, SurgiFlow tracks live milestones and adds a **25-minute sterilization buffer** between surgeries to display a **30-minute rolling window** (`Start - 15m` to `Start + 15m`) on the Patient Tracker.

### 3. Predictive Cancellation Early-Warning (`6:00 PM` Hard Cutoff)
* **Amber Alert (`5:30 PM – 6:00 PM`):** Warns OT coordinators that cumulative delays are pushing a case near shift end.
* **Red Alert (`> 6:00 PM` across all 3 OTs):** Triggers *before* pre-op prep begins—halting unnecessary fasting for the lowest-scoring elective case and auto-booking them into Tomorrow's **9:00 AM** priority slot.

---

## 🏗️ System Architecture

```text
[ LIVE EVENTS ]
  ├── ⚡ Level-1 Emergency Arrives (Urgency = 10)
  ├── ⏱️ Active Surgery Overruns (> 20% delay)
  └── ➕ New Surgery Added via Form
          │
          ▼
[ STEP 1: WEIGHTED SCORING ]
  Rank waiting pool: (Urgency × 5) + (Fasting × 2.5) + (History × 2) - (Overrun Risk × 1.5)
          │
          ▼
[ STEP 2: 3-OT GREEDY LOAD BALANCING ]
  Assign highest-scoring patient ──► Earliest free OT (OT-1 / OT-2 / OT-3) + 25m Buffer
          │
          ▼
[ STEP 3: 6:00 PM CUTOFF CHECK ]
  Projected Finish > 6:00 PM across all 3 OTs?
   ├── NO  ──► ✅ Keep on Today's Timeline (Update ±15m Rolling Window on Patient View)
   └── YES ──► 🛑 Red Alert Before Prep ──► Postpone lowest-scoring case to Tomorrow 9:00 AM