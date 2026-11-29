// Placeholder for npm scripts whose real implementation arrives in a later task.
// Usage: node scripts/todo.mjs <script-name> <task-id>
const [name = "script", ...task] = process.argv.slice(2);
console.log(
  `[todo] "${name}" is not implemented yet (planned: ${task.join(" ") || "see TASKS.md"}).`,
);
