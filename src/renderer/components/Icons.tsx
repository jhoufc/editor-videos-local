import type { ReactNode } from 'react';

/**
 * Ícones em SVG embutido (sem dependência nem recurso externo). A forma muda com o
 * estado: mudo, oculto e bloqueado não dependem só de cor (T4).
 */
function Svg({ children }: { children: ReactNode }) {
  return (
    <svg
      className="icon"
      viewBox="0 0 16 16"
      width="14"
      height="14"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

const Slash = () => <path d="M2.5 2.5l11 11" />;

export const SpeakerIcon = ({ off }: { off: boolean }) => (
  <Svg>
    <path d="M2.5 6v4h2.5l3.5 3V3L5 6z" />
    {off ? <Slash /> : <path d="M11 5.5a3.5 3.5 0 0 1 0 5" />}
  </Svg>
);

export const EyeIcon = ({ off }: { off: boolean }) => (
  <Svg>
    <path d="M1.5 8S4 3.5 8 3.5 14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z" />
    <circle cx="8" cy="8" r="1.75" />
    {off && <Slash />}
  </Svg>
);

export const LockIcon = ({ open }: { open: boolean }) => (
  <Svg>
    <rect x="3.5" y="7" width="9" height="6.5" rx="1" />
    <path d={open ? 'M5.5 7V4.75A2.5 2.5 0 0 1 10.3 4' : 'M5.5 7V4.75a2.5 2.5 0 0 1 5 0V7'} />
  </Svg>
);

export const ChevronIcon = ({ open }: { open: boolean }) => (
  <Svg>
    <path d={open ? 'M4 6l4 4 4-4' : 'M6 4l4 4-4 4'} />
  </Svg>
);

export const MoreIcon = () => (
  <Svg>
    <path d="M3 8h.01M8 8h.01M13 8h.01" strokeWidth="2.25" />
  </Svg>
);

export const GridIcon = () => (
  <Svg>
    <rect x="2.5" y="2.5" width="11" height="11" rx="1" />
    <path d="M6.17 2.5v11M9.83 2.5v11M2.5 6.17h11M2.5 9.83h11" />
  </Svg>
);

export const FullscreenIcon = ({ exit }: { exit: boolean }) => (
  <Svg>
    <path
      d={
        exit
          ? 'M6 2.5V6H2.5M10 2.5V6h3.5M6 13.5V10H2.5M10 13.5V10h3.5'
          : 'M2.5 6V2.5H6M10 2.5h3.5V6M2.5 10v3.5H6M13.5 10v3.5H10'
      }
    />
  </Svg>
);

/** Aba Propriedades: controles deslizantes. */
export const SlidersIcon = () => (
  <Svg>
    <path d="M2.5 4.5h11M2.5 11.5h11" />
    <circle cx="6" cy="4.5" r="1.6" fill="var(--panel)" />
    <circle cx="10.5" cy="11.5" r="1.6" fill="var(--panel)" />
  </Svg>
);

/** Aba Transições: dois quadros sobrepostos. */
export const TransitionIcon = () => (
  <Svg>
    <rect x="2" y="3.5" width="7.5" height="6" rx="1" />
    <rect x="6.5" y="6.5" width="7.5" height="6" rx="1" fill="var(--panel)" />
  </Svg>
);

/** Aba Transcrição: linhas de texto. */
export const TextLinesIcon = () => (
  <Svg>
    <path d="M2.5 4h11M2.5 7h11M2.5 10h8M2.5 13h5" />
  </Svg>
);
