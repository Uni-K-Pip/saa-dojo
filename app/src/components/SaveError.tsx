/** 保存に失敗した理由（useSaveAction の error） */
export function SaveError({ text }: { text: string }) {
  return text ? (
    <p className="notice warn" role="alert">
      {text}
    </p>
  ) : null;
}
