<template>
  <div class="todo-view">
    <div class="terminal-line">
      <span class="terminal-info">TODO</span>
      <span class="terminal-output">Implement syntax highlighting for lifetimes</span>
    </div>
    <div class="terminal-line">
      <span class="terminal-info">TODO</span>
      <span class="terminal-output">Add auto-completion support</span>
    </div>
    <div class="terminal-line">
      <span class="terminal-warn">FIXME</span>
      <span class="terminal-output">Handle edge case in file watcher</span>
    </div>
  </div>
</template>

<style scoped>
.todo-view { font-family: 'JetBrains Mono', 'Consolas', monospace; font-size: 12px; line-height: 18px; }
.terminal-line { margin: 1px 0; }
.terminal-info { color: var(--accent-blue); }
.terminal-warn { color: var(--accent-orange); }
.terminal-output { color: var(--text-primary); }
</style>
