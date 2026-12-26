/** 极简空状态（Side B spec §4）：仅一行留白诗意文案，无引导按钮 */
export function EmptyState() {
  return (
    <div role="status" className="fade-in py-20 text-center">
      <p className="font-serif text-[17px] text-secondary">留白处，留给今天的 B 面</p>
    </div>
  );
}
