<template>
  <div class="placeholder-view">
    <div class="placeholder-icon">♻</div>
    <div class="placeholder-title">Cargo</div>
    <div class="placeholder-desc">Cargo.toml 依赖与特性</div>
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
