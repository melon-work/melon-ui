<template>
  <div class="placeholder-view">
    <div class="placeholder-icon">⚖</div>
    <div class="placeholder-title">模块</div>
    <div class="placeholder-desc">Rust 模块树</div>
  </div>
</template>

<style scoped>
.placeholder-view {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  height: 100%;
  gap: 8px;
  color: var(--text-secondary);
}
.placeholder-icon { font-size: 24px; }
.placeholder-title { font-size: 13px; font-weight: 600; color: var(--text-primary); }
.placeholder-desc { font-size: 11px; }
</style>
