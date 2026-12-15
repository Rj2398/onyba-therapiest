import React from 'react'

interface ViewSummaryChatModalProps {
  patientData?: {
    ai_summary?: unknown;
  };
}

const renderSummary = (summary: string) => {
  const blocks: React.ReactNode[] = [];
  let listItems: React.ReactNode[] = [];

  const normalizedSummary = summary.replace(/\\n/g, '\n');

  const renderInline = (text: string, key: string) =>
    text.split(/(\*\*.+?\*\*)/g).map((part, index) =>
      part.startsWith('**') && part.endsWith('**') ? (
        <strong key={`${key}-${index}`}>{part.slice(2, -2)}</strong>
      ) : (
        part
      )
    );

  const flushList = () => {
    if (listItems.length === 0) return;
    blocks.push(
      <ul key={`list-${blocks.length}`} className="ony-summary-v2-bullet-list">
        {listItems}
      </ul>
    );
    listItems = [];
  };

  normalizedSummary.split(/\r?\n/).forEach((rawLine, index) => {
    const line = rawLine.trim();
    if (!line) {
      flushList();
      return;
    }

    const heading = line.match(/^#{1,6}\s+(.+)$/);
    if (heading) {
      flushList();
      blocks.push(
        <h4
          key={`heading-${index}`}
          style={{ fontSize: '16px', fontWeight: 600, margin: '0 0 12px' }}
        >
          {renderInline(heading[1], `heading-${index}`)}
        </h4>
      );
      return;
    }

    const listItem = line.match(/^[-*]\s+(.+)$/);
    if (listItem) {
      listItems.push(
        <li key={`item-${index}`}>
          {renderInline(listItem[1], `item-${index}`)}
        </li>
      );
      return;
    }

    flushList();

    const sectionLabel = line.match(/^\*\*(.+?):\*\*$/);
    if (sectionLabel) {
      blocks.push(
        <h5
          key={`label-${index}`}
          style={{
            fontSize: '14.5px',
            fontWeight: 600,
            margin: '12px 0 6px',
          }}
        >
          {sectionLabel[1].replace(/:$/, '')}
        </h5>
      );
      return;
    }

    const labelWithValue = line.match(/^\*\*(.+?):\*\*\s*(.*)$/);
    if (labelWithValue) {
      blocks.push(
        <p
          key={`label-value-${index}`}
          style={{ margin: '0 0 8px', lineHeight: 1.6 }}
        >
          <strong>{labelWithValue[1]}:</strong>
          {labelWithValue[2] ? ` ${labelWithValue[2]}` : ''}
        </p>
      );
      return;
    }

    const isMainTitle =
      index === normalizedSummary
        .split(/\r?\n/)
        .findIndex((item) => item.trim());

    if (isMainTitle) {
      blocks.push(
        <h4
          key={`title-${index}`}
          style={{ fontSize: '16px', fontWeight: 600, margin: '0 0 12px' }}
        >
          {renderInline(line, `title-${index}`)}
        </h4>
      );
      return;
    }

    blocks.push(
      <p key={`paragraph-${index}`} style={{ margin: '0 0 8px', lineHeight: 1.6 }}>
        {renderInline(line, `paragraph-${index}`)}
      </p>
    );
  });

  flushList();
  return blocks;
};

const ViewSummaryChatModal = ({ patientData }: ViewSummaryChatModalProps) => {
  return (
    <>
      <div className="modal fade" id="aiSummaryModal1" tabIndex={-1} aria-labelledby="aiSummaryModalLabel" aria-hidden="true">
    <div className="modal-dialog modal-dialog-centered modal-lg">
        <div className="modal-content dbt-popup-content-box">
            
            <div className="modal-header dbt-popup-header">
                <div className="dbt-popup-title-group">
                    <div className="dbt-popup-ai-icon">
                       <img src="/images/ai-summary-icon.svg" alt=""/>
                    </div>
                    <h5 className="modal-title dbt-popup-title" id="aiSummaryModalLabel">Patient’s Ony AI Summary</h5>
                </div>
                <button type="button" className="dbt-popup-close-btn" data-bs-dismiss="modal" aria-label="Close">
                    <img src="/images/close-btn-popup.svg" alt=""/>
                </button>
            </div>

            <div className="modal-body dbt-popup-body">
                <div className="dbt-popup-inner-card">
                    <div className="ony-summary-v2-content-card p-3">
                        {patientData?.ai_summary ? (
                            typeof patientData.ai_summary === 'string' ? (
                                renderSummary(patientData.ai_summary)
                            ) : Array.isArray(patientData.ai_summary) ? (
                                <ul className="ony-summary-v2-bullet-list">
                                    {patientData.ai_summary.map((item: unknown, idx: number) => (
                                        <li key={idx}>
                                            {typeof item === 'string' ? (
                                                <p>{item}</p>
                                            ) : (
                                                <>
                                                    <strong>
                                                        {typeof item === 'object' && item !== null && 'title' in item && typeof item.title === 'string'
                                                            ? item.title
                                                            : typeof item === 'object' && item !== null && 'heading' in item && typeof item.heading === 'string'
                                                              ? item.heading
                                                              : `Point ${idx + 1}`}
                                                    </strong>
                                                    <p>
                                                        {typeof item === 'object' && item !== null
                                                            ? ('description' in item && typeof item.description === 'string'
                                                                ? item.description
                                                                : 'content' in item && typeof item.content === 'string'
                                                                  ? item.content
                                                                  : '')
                                                            : ''}
                                                    </p>
                                                </>
                                            )}
                                        </li>
                                    ))}
                                </ul>
                            ) : (
                                <p className="mb-0">
                                    {JSON.stringify(patientData.ai_summary)}
                                </p>
                            )
                        ) : (
                            <p className="text-muted mb-0">No Ony AI summary available.</p>
                        )}
                    </div>
                </div>
            </div>

        </div>
    </div>
     </div>
    </>
  )
}

export default ViewSummaryChatModal
