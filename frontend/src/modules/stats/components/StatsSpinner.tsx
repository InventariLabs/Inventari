import LoadingSpinner from "@/components/LoadingSpinner";

/** A tab's own wait, under the tabs, which stay on screen. */
export default function StatsSpinner() {
  return (
    <div className="flex justify-center items-center py-16">
      <LoadingSpinner />
    </div>
  );
}
