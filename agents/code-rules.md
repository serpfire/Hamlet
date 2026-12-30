<!-- Rules for the code itself. Builders work to them, reviewers hold the work to them, and the orchestrator plans by them. One rule a line, each beginning with a dash. -->
- Write nothing twice. Before you add a component, function, style or query, search the repo for one that does the job, and use or extend it. A near copy is a copy.
- Put each outside service, provider or data source behind one adapter with a shared interface. The rest of the code uses the interface and never asks which one it has.
