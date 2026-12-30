-- Registro dos anexos no banco (antes ficava em uploads/.files.json).
CREATE TABLE document_files (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id varchar(100) NOT NULL,
  document_instance_id uuid NOT NULL REFERENCES document_instances(id) ON DELETE CASCADE,
  original_name varchar(255) NOT NULL,
  storage_provider varchar(20) NOT NULL,
  storage_key varchar(500) NOT NULL,
  mime_type varchar(150) NULL,
  size_bytes integer NOT NULL DEFAULT 0,
  attachment_type varchar(100) NULL,
  description text NULL,
  uploaded_by_id varchar(100) NULL,
  uploaded_by_name varchar(180) NULL,
  created_at timestamp(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  deleted_at timestamp(6) NULL,
  deleted_by_name varchar(180) NULL
);
CREATE INDEX idx_document_files_instance ON document_files(document_instance_id, created_at);

-- Versoes substituidas de um workflow continuam existindo para os documentos que nasceram nelas.
-- A regra "um workflow por processo" passa a valer somente para a versao vigente.
DROP INDEX IF EXISTS idx_workflows_account_process_unique;
CREATE UNIQUE INDEX idx_workflows_account_process_unique ON workflows(account_id, process_id)
  WHERE (process_id IS NOT NULL AND status <> 'superseded');
