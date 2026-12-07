<template>
  <div class="debug-view">
    <div class="terminal-line terminal-info">Debugger connected to target process</div>
    <div class="terminal-line terminal-output">Breakpoint hit: src/main.rs:12</div>
    <div class="terminal-line terminal-output">&gt; theme = Theme::dark()</div>
    <div class="terminal-line terminal-output">  theme = { bg: "#2b2d30", fg: "#bbbbbb" }</div>
    <div class="terminal-line"></div>
    <div class="terminal-line terminal-info">Variables:</div>
    <div class="terminal-line terminal-output">  cc       = CreationContext { ... }</div>
    <div class="terminal-line terminal-output">  theme    = Theme { name: "dark" }</div>
  </div>
</template>

<style scoped>
.debug-view { font-family: 'JetBrains Mono', 'Consolas', monospace; font-size: 12px; line-height: 18px; }
.terminal-line { margin: 1px 0; }
.terminal-info { color: var(--accent-blue); }
.terminal-output { color: var(--text-primary); }
</style>
