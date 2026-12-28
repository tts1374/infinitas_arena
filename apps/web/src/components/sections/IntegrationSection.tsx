import { Cable, ExternalLink } from "lucide-react";
import type { FC } from "react";

export const IntegrationSection: FC = () => (
  <section className="border-y border-white/5 bg-[#111116] px-6 py-20">
    <div className="mx-auto max-w-6xl">
      <h2 className="mb-10 text-center text-3xl font-black tracking-wider text-cyan-400 md:text-4xl">
        連携ツール
      </h2>
      <article className="mx-auto max-w-2xl rounded-2xl border border-white/5 bg-[#1C1C22] p-6">
        <div className="mb-4 inline-flex h-12 w-12 items-center justify-center rounded-xl bg-cyan-500/10">
          <Cable size={22} className="text-cyan-400" />
        </div>
        <h3 className="mb-2 text-lg font-bold">打鍵カウンタv3</h3>
        <p className="mb-4 text-sm leading-relaxed text-gray-400">
          ローカル API v1 で INFINITAS のスコアとリザルトを自動連携します。プレー中も EX SCORE や BP を対戦画面で確認できます。
        </p>
        <a
          href="https://github.com/dj-kata/inf_daken_counter_obsw/releases/tag/3.10.0pre"
          target="_blank"
          rel="noreferrer"
          className="inline-flex items-center gap-2 text-sm font-semibold text-cyan-300 hover:text-cyan-200"
        >
          ローカル API 対応版を入手
          <ExternalLink size={14} />
        </a>
      </article>
    </div>
  </section>
);
