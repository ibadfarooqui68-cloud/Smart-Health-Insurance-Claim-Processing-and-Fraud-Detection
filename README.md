# Smart Health Insurance Claim Processing OS Simulator

A polished Node.js web dashboard for the Operating System CCP: **Smart Health Insurance Claim Processing and Fraud Detection System**.

## What this project demonstrates

- Claims are treated as OS processes.
- Claim queue represents the ready queue.
- CPU scheduling is simulated using FCFS, Priority Scheduling, and Round Robin.
- Uploaded documents and claim data consume simulated memory.
- Memory allocation is simulated using First Fit, Best Fit, and Worst Fit.
- Officer review represents a synchronized critical section.
- Claim decisions are represented through audit logging.

## How to run

1. Install Node.js LTS.
2. Extract this folder.
3. Open the folder in VS Code.
4. Open terminal.
5. Run:

```bash
npm start
```

If VS Code PowerShell blocks npm scripts, run:

```bash
npm.cmd start
```

Then open:

```text
http://localhost:3000
```

## Useful pages

- `/login` - role selection screen
- `/dashboard` - main dashboard
- `/submit-claim` - hospital claim submission
- `/officer-review` - officer review workflow
- `/tracking` - policyholder claim tracking
- `/os-simulation` - CPU scheduling and memory allocation simulator

## Project structure

```text
os-ccp-nodejs-health-claim-system/
├── server.js
├── package.json
├── data/
│   ├── claims.json
│   └── sample-claims.json
├── public/
│   ├── css/style.css
│   └── js/app.js
├── views/
├── diagrams/
└── screenshots/
```

## Presentation tip

During your viva, open the **OS Simulation** page and run scheduling plus memory allocation. Explain that this project is not only a health insurance dashboard; it maps the claim workflow to core Operating System concepts.
