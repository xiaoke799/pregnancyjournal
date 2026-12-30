<template>
  <!-- 首页插画仅作装饰。月牙边沿与云层分开，深浅主题共用同一构图。 -->
  <svg class="home-moon" viewBox="0 0 300 230" fill="none" aria-hidden="true" focusable="false">
    <defs>
      <linearGradient id="home-moon-light" x1="0" y1="0" x2=".75" y2="1">
        <stop stop-color="#fff6cd" /><stop offset="1" stop-color="#ffc590" />
      </linearGradient>
      <linearGradient id="home-moon-fur" x1=".4" y1="0" x2=".6" y2="1">
        <stop stop-color="#fffdf8" /><stop offset="1" stop-color="#ffe6e4" />
      </linearGradient>
      <path id="home-twinkle" d="M0-12Q1-1 9 0 1 1 0 12-1 1-9 0-1-1 0-12Z" />
    </defs>
    <circle cx="163" cy="112" r="103" fill="var(--accent-lilac)" opacity=".08" />
    <circle cx="163" cy="112" r="87" fill="var(--accent-peach)" opacity=".12" />
    <g stroke="var(--accent-lilac)" stroke-linecap="round" opacity=".65">
      <path d="M65 0v43M247 0v64M222 0v30" stroke-dasharray="3 4" />
    </g>
    <g fill="url(#home-moon-light)">
      <path d="m65 37 4 8 9 1-7 7 2 9-8-4-8 4 2-9-7-7 9-1Z" />
      <path d="m247 56 5 10 10 2-7 7 1 11-9-5-9 5 2-11-8-7 11-2Z" />
      <circle cx="222" cy="32" r="5" />
    </g>
    <g fill="var(--accent-warm)"><use href="#home-twinkle" x="102" y="67" /><use href="#home-twinkle" x="254" y="142" /></g>
    <g fill="var(--accent-lilac)"><use href="#home-twinkle" x="45" y="119" /><use href="#home-twinkle" x="181" y="31" /></g>
    <path d="M18 185c1-10 10-17 20-16 4-26 39-30 51-9 14-12 35-5 39 11 18-4 28 6 30 14Z" fill="var(--accent-lilac)" opacity=".35" />
    <path d="M201 44a84 84 0 1 1-120 87c42 50 125 5 120-87Z" fill="#eda97d" />
    <path d="M201 40a83 83 0 1 1-120 87c44 48 124 4 120-87Z" fill="url(#home-moon-light)" />
    <path d="M120 178q53 32 102-10" stroke="#fff1ca" stroke-width="3" stroke-linecap="round" opacity=".8" />
    <g transform="rotate(-13 158 124)" stroke-linecap="round" stroke-linejoin="round">
      <ellipse cx="171" cy="135" rx="41" ry="27" fill="url(#home-moon-fur)" />
      <circle cx="209" cy="126" r="11" fill="#fff9f5" />
      <path d="M149 102c-12-23 0-65 14-57 12 7 0 44-4 55m-27 6c-34-8-55-41-40-49 14-7 39 20 52 43" fill="url(#home-moon-fur)" />
      <path d="M154 86q0-24 7-30m-30 34q-14-18-28-23" stroke="#f6b9be" stroke-width="7" />
      <path d="M106 121c0-20 17-36 39-36s37 18 37 38c0 21-17 31-39 31s-37-12-37-33Z" fill="url(#home-moon-fur)" />
      <g fill="#f6abb4" opacity=".75"><ellipse cx="118" cy="130" rx="7" ry="4" /><ellipse cx="162" cy="130" rx="7" ry="4" /></g>
      <path d="M119 119q5 6 11 0m19 0q5 6 11 0m-24 13q3 2 4-2 2 4 5 2" stroke="#785468" stroke-width="2.3" />
      <path d="M137 126q3-2 6 0l-3 4Z" fill="#b57880" />
      <path d="M163 144q22-9 24-30c11 3 20 14 17 28-3 12-21 18-39 15Z" fill="#dfa6ce" />
      <path d="M175 148q16-7 19-24" stroke="#fff2f5" stroke-width="3" />
      <ellipse cx="154" cy="151" rx="13" ry="8.5" fill="#fff6ef" />
      <ellipse cx="119" cy="146" rx="12" ry="8" fill="#fff6ef" />
    </g>
    <path d="M137 208c3-12 14-20 28-16 6-21 30-22 39-10 10-24 43-23 49 1 19-6 30 9 29 25Z" fill="var(--accent-lilac)" opacity=".52" />
    <path d="M158 214c4-13 14-17 27-14 6-19 31-20 39-4 11-8 29-6 32 9 9-2 18 3 19 9Z" fill="var(--bg-card)" opacity=".88" />
    <g fill="var(--accent-peach)"><circle cx="72" cy="94" r="3.5" /><circle cx="271" cy="110" r="3" /><circle cx="96" cy="199" r="3" /></g>
  </svg>
</template>

<style scoped>
.home-moon {
  position: absolute;
  pointer-events: none;
  top: 0;
  right: 0;
  height: 100%;
  width: 43%;
  max-width: 330px;
}
</style>
