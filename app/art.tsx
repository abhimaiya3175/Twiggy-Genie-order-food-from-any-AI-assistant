export function Feast() {
  return (
    <svg className="feast" viewBox="0 0 440 320" aria-hidden>
      <defs>
        <pattern
          id="grain"
          width="18"
          height="18"
          patternUnits="userSpaceOnUse"
        >
          <path
            d="M1 5l6 2M12 1l-2 6M6 12l5 3M15 12l2-2"
            stroke="#e4b563"
            strokeWidth="2.5"
            strokeLinecap="round"
          />
        </pattern>
        <g id="leaf">
          <path d="M0 0 Q-48 -30 -10 -72 Q24 -35 0 0" fill="#56a663" />
          <path d="M0 0L-10 -60" stroke="#174b36" strokeWidth="3" />
        </g>
        <g id="piece">
          <rect x="-21" y="-18" width="42" height="36" rx="9" fill="#a13114" />
          <rect x="-19" y="-22" width="40" height="33" rx="7" fill="#ffb433" />
          <path
            d="M-12 -18h24"
            stroke="#ffe6a9"
            strokeWidth="4"
            strokeLinecap="round"
          />
        </g>
      </defs>
      <g transform="translate(212 161) rotate(-16)">
        <g transform="translate(-91 -60) rotate(-37)">
          <use href="#leaf" />
          <use href="#leaf" transform="rotate(-52)" />
          <use href="#leaf" transform="rotate(47)" />
        </g>
        <circle cy="12" r="141" fill="#2d281b" opacity=".24" />
        <circle r="141" fill="#fff8da" />
        <circle
          r="130"
          fill="none"
          stroke="#d4ad59"
          strokeDasharray="3 8"
          strokeWidth="5"
        />
        <circle r="117" fill="#ffe8b4" />
        <circle r="114" fill="url(#grain)" />
        <path
          d="M-94 70A117 117 0 0 1 79 -86Q110 -28 54 9T-94 70"
          fill="#ed5722"
        />
        {[
          [-77, -21, 35],
          [-37, -68, 38],
          [9, -30, 60],
          [29, -76, -10],
          [-45, 8, -11],
          [53, -27, 20],
          [-83, 23, -28],
        ].map(([x, y, r]) => (
          <use
            key={x}
            href="#piece"
            transform={`translate(${x} ${y}) rotate(${r})`}
          />
        ))}
        <path
          d="M-100 6Q-34 -27 -40 -58T8 -66T61 -65"
          fill="none"
          stroke="#ffedb5"
          strokeWidth="5"
          strokeLinecap="round"
        />
        {[
          [-50, -32],
          [40, -60],
          [-15, 0],
          [18, 60],
          [-57, 62],
        ].map(([x, y]) => (
          <g key={x} transform={`translate(${x} ${y}) scale(.32)`}>
            <use href="#leaf" />
            <use href="#leaf" transform="rotate(70)" />
            <use href="#leaf" transform="rotate(-60)" />
          </g>
        ))}
        <g transform="translate(81 54)">
          <circle cy="5" r="49" fill="#5d331b" opacity=".2" />
          <circle r="48" fill="#fff" />
          <circle r="40" fill="#45804c" />
          <path
            d="M-27 0q26 34 47 8t-20 -24t-3 20"
            stroke="#abc851"
            strokeWidth="5"
            fill="none"
          />
        </g>
      </g>
      <g fill="#ffd76f">
        <path d="M365 1q0 41 37 41q-37 0 -37 41q0 -41 -37 -41q37 0 37 -41M63 199q0 30 29 30q-29 0 -29 30q0 -30 -29 -30q29 0 29 -30" />
      </g>
    </svg>
  );
}
