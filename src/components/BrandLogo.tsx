import { defineComponent } from 'vue';

export const BrandLogo = defineComponent({
  name: 'BrandLogo',
  props: {
    size: {
      type: Number,
      default: 30,
    },
  },
  setup(props) {
    return () => (
      <svg
        width={props.size}
        height={props.size}
        viewBox="0 0 64 64"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        class="brand-logo-svg"
        aria-hidden="true"
      >
        <rect
          x="1"
          y="1"
          width="62"
          height="62"
          rx="14"
          fill="#18181b"
          stroke="#ffffff"
          stroke-opacity="0.1"
          stroke-width="1.4"
        />
        <circle cx="32" cy="14" r="2.6" fill="#d9483b" />
        <path
          d="M11 26 C17 25 21 22 23 18.5 C27 20 37 20 41 18.5 C43 22 47 25 53 26"
          stroke="#e5a93c"
          stroke-width="2.4"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
        <path
          d="M11 26.8 C17 26.2 21 23.2 23 19.8 C27 21.2 37 21.2 41 19.8 C43 23.2 47 26.2 53 26.8 C49 30.2 44 31.2 32 31.2 C20 31.2 15 30.2 11 26.8 Z"
          fill="#18181b"
          stroke="#fafaf9"
          stroke-width="2.4"
          stroke-linejoin="round"
        />
        <path
          d="M20.5 34.5 L18 46.5 M26.5 34.5 L32 46.5 L37.5 34.5 M43.5 34.5 L46 46.5"
          stroke="#fafaf9"
          stroke-width="3.2"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
        <circle cx="18" cy="48.5" r="4.2" fill="#e5a93c" />
        <circle cx="18" cy="48.5" r="1.9" fill="#fafaf9" />
        <circle cx="32" cy="48.5" r="4.2" fill="#e5a93c" />
        <circle cx="32" cy="48.5" r="1.9" fill="#fafaf9" />
        <circle cx="46" cy="48.5" r="4.2" fill="#e5a93c" />
        <circle cx="46" cy="48.5" r="1.9" fill="#fafaf9" />
      </svg>
    );
  },
});
