import styles from "./route-activity-line.module.css";

export function RouteActivityLine() {
  return (
    <div role="progressbar" aria-label="Loading page" className={styles.track}>
      <span className={styles.line} />
    </div>
  );
}
