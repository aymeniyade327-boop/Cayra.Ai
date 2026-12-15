import { motion } from 'motion/react';
import { CayraLogo } from './CayraLogo';

export function LoadingScreen() {
  return (
    <motion.div
      initial={{ opacity: 1 }}
      exit={{ opacity: 0, transition: { duration: 0.35, ease: [0.16, 1, 0.3, 1] } }}
      className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-gradient-to-b from-white via-blue-50/50 to-white px-6"
      role="status"
      aria-label="Loading Cayra.Ai"
    >
      <div className="relative flex items-center justify-center mb-8">
        {/* Outer soft pulsing halo */}
        <div
          className="absolute w-32 h-32 rounded-full border border-blue-200/80 animate-bm-ring"
          aria-hidden="true"
        />
        {/* Rotating geometric orbit ring */}
        <div
          className="absolute w-24 h-24 rounded-full border-2 border-transparent border-t-blue-600 border-r-blue-400/50 animate-bm-orbit"
          aria-hidden="true"
        />
        <motion.div
          initial={{ scale: 0.88, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
        >
          <CayraLogo size={56} />
        </motion.div>
      </div>

      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.12, duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
        className="text-center"
      >
        <h1 className="text-2xl font-bold tracking-tight text-slate-950">
          Cayra<span className="text-blue-600">.Ai</span>
        </h1>
        <p className="mt-2 text-sm text-slate-500">
          Preparing your workspace
        </p>
      </motion.div>

      <div className="mt-7 w-44 h-1 rounded-full bg-blue-100 overflow-hidden" aria-hidden="true">
        <motion.div
          className="h-full bg-blue-600 rounded-full"
          initial={{ x: '-100%' }}
          animate={{ x: '100%' }}
          transition={{
            repeat: Infinity,
            duration: 1.25,
            ease: 'easeInOut',
          }}
        />
      </div>
    </motion.div>
  );
}
