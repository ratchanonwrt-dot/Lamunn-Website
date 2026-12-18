/** ย้ายหนึ่งรายการโดยรักษาข้อมูลทั้งก้อนไว้ เพื่อให้ทุกแท็บจัดลำดับด้วยกติกาเดียวกัน */
export function reorderList<T>(items: readonly T[], sourceIndex: number, targetIndex: number): T[] {
  if (
    !Number.isInteger(sourceIndex)
    || !Number.isInteger(targetIndex)
    || sourceIndex < 0
    || targetIndex < 0
    || sourceIndex >= items.length
    || targetIndex >= items.length
    || sourceIndex === targetIndex
  ) {
    return [...items];
  }

  const reordered = [...items];
  const [moved] = reordered.splice(sourceIndex, 1);
  reordered.splice(targetIndex, 0, moved);
  return reordered;
}
