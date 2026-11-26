import { Tab, Tabs, Tooltip } from '@mui/material';
import { useEffect, useRef, useSyncExternalStore, type SyntheticEvent } from 'react';
import type { DiffWorkspaceService } from './diff_workspace_service';

interface DiffWorkspaceTabsProps {
    workspace: DiffWorkspaceService;
}

const FILES_TAB_INDEX = 0;

function fileName(path: string) {
    return path.split('/').at(-1) ?? path;
}

function handleScrollerWheel(event: WheelEvent) {
    const scroller = event.currentTarget;
    if (!(scroller instanceof HTMLElement)) return;
    if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
    if (scroller.scrollWidth <= scroller.clientWidth) return;

    event.preventDefault();
    scroller.scrollLeft += event.deltaY;
}

/** Fixed `Files` tab followed by horizontally scrolling file tabs labelled with the filename only. */
export function DiffWorkspaceTabs({ workspace }: DiffWorkspaceTabsProps) {
    const scrollerRef = useRef<HTMLDivElement>(null);
    const openPaths = useSyncExternalStore(workspace.subscribeOpenPaths, workspace.getOpenPaths, workspace.getOpenPaths);
    const activePath = useSyncExternalStore(workspace.subscribeActivePath, workspace.getActivePath, workspace.getActivePath);
    const activeIndex = activePath === null ? FILES_TAB_INDEX : openPaths.indexOf(activePath) + 1;

    useEffect(() => {
        const scroller = scrollerRef.current;
        if (!scroller) return;

        scroller.addEventListener('wheel', handleScrollerWheel, { passive: false });

        return () => scroller.removeEventListener('wheel', handleScrollerWheel);
    }, []);

    const handleChange = (_event: SyntheticEvent, index: number) => {
        if (index === FILES_TAB_INDEX) {
            workspace.showFiles();
            return;
        }
        const path = openPaths[index - 1];
        if (path) workspace.openFile(path);
    };

    return (
        <Tabs
            allowScrollButtonsMobile
            aria-label="Changed file tabs"
            onChange={handleChange}
            scrollButtons="auto"
            slotProps={{ scroller: { ref: scrollerRef } }}
            sx={{
                borderBottom: 1,
                borderColor: 'divider',
                flexShrink: 0,
                minHeight: 40,
                '& .MuiTabs-indicator': { height: 2 },
                '& .MuiTab-root': { color: 'text.secondary', minHeight: 40, py: 0, textTransform: 'none' },
                '& .MuiTab-root.Mui-selected': { color: 'primary.main' },
            }}
            value={activeIndex}
            variant="scrollable"
        >
            <Tab label="Files" value={FILES_TAB_INDEX} />
            {openPaths.map((path, index) => (
                <Tab
                    aria-label={path}
                    key={path}
                    label={<Tooltip title={path}><span>{fileName(path)}</span></Tooltip>}
                    value={index + 1}
                />
            ))}
        </Tabs>
    );
}
