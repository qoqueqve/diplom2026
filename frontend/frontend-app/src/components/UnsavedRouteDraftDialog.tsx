import React from 'react';

type UnsavedRouteDraftDialogProps = {
  onContinueEditing: () => void;
  onDiscard: () => void;
  onSaveDraft: () => void;
};

const UnsavedRouteDraftDialog: React.FC<UnsavedRouteDraftDialogProps> = ({
  onContinueEditing,
  onDiscard,
  onSaveDraft,
}) => {
  return (
    <div
      className="modal-overlay modal-overlay-nested modal-overlay-confirm"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onContinueEditing();
      }}
    >
      <div className="modal-panel confirm-dialog-panel" role="dialog" aria-modal="true" aria-labelledby="unsaved-draft-title">
        <div className="modal-panel-header">
          <h2 id="unsaved-draft-title">Незбережені дані</h2>
        </div>
        <div className="modal-panel-body">
          <p className="subtitle" style={{ marginTop: 0 }}>
            Ви почали створювати замовлення. Закрити форму без збереження чи зберегти чернетку на цьому пристрої?
          </p>
          <div className="confirm-dialog-actions">
            <button type="button" className="btn-secondary" onClick={onContinueEditing}>
              Продовжити редагування
            </button>
            <button type="button" className="btn-ghost" onClick={onDiscard}>
              Закрити без збереження
            </button>
            <button type="button" onClick={onSaveDraft}>
              Зберегти чернетку
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

export default UnsavedRouteDraftDialog;
