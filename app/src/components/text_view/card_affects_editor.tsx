import { Autocomplete, TextField } from '@mui/material';
import type { Card } from '../../data/data_types';
import type { CardBinding, CardMarkdownDataSource } from '../editor/data_sources/card_markdown_data_source';
import { useProjectReadOnly } from '../hooks/use_project_read_only';
import { useRepositoryFiles } from '../hooks/use_repository_files';
import { filterAffectsSuggestions } from './affects_suggestions';
import { useCardFilePaths } from './use_card_file_paths';

interface CardAffectsEditorProps {
    binding: CardBinding
    card: Card
    dataSource: CardMarkdownDataSource
}

export function CardAffectsEditor({ binding, card, dataSource }: CardAffectsEditorProps) {
    const repositoryFiles = useRepositoryFiles();
    const affects = useCardFilePaths(card, 'affects');
    const readOnly = useProjectReadOnly();
    const cardInternalId = card.header.internalId;

    const filterOptions = (files: string[], { inputValue }: { inputValue: string }) =>
        filterAffectsSuggestions(files, affects, card.path, inputValue);

    const handleChange = (_event: unknown, paths: string[]) => {
        if (readOnly || !cardInternalId) return;
        if (paths.length > affects.length) {
            const path = paths[paths.length - 1];
            if (path === card.path || affects.includes(path) || !repositoryFiles.includes(path)) return;
        }
        dataSource.updateActiveCardAffects(binding, cardInternalId, paths);
    };

    return (
        <Autocomplete
            disableClearable
            filterOptions={filterOptions}
            freeSolo
            multiple
            onChange={handleChange}
            options={repositoryFiles}
            readOnly={readOnly || !cardInternalId}
            renderInput={(params) => (
                <TextField
                    {...params}
                    placeholder={affects.length ? undefined : 'None'}
                    slotProps={{
                        ...params.slotProps,
                        htmlInput: { ...params.slotProps.htmlInput, 'aria-label': 'Add affected file' },
                    }}
                />
            )}
            size="small"
            sx={{ flex: 1, minWidth: 0 }}
            value={affects}
        />
    );
}
