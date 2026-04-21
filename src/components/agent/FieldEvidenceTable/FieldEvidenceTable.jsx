import styles from './FieldEvidenceTable.module.css';

export function FieldEvidenceTable({ fields }) {
  return (
    <details className={styles.wrapper}>
      <summary className={styles.summary}>View raw field evidence</summary>
      <table className={styles.table}>
        <thead>
          <tr>
            <th>Column</th>
            <th>Sample Values</th>
            <th>Data Type</th>
            <th>Null %</th>
          </tr>
        </thead>
        <tbody>
          {fields.map(f => (
            <tr key={f.column}>
              <td>{f.column}</td>
              <td title={f.sampleValues}>{f.sampleValues}</td>
              <td>{f.dataType}</td>
              <td>{f.nullPercent}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}
