import { Box, Button, Stack, Typography } from '@mui/material'
import { agentAccountService } from '../../../../services/agents/agent_account_service'
import type { AgentAuthenticationRequiredEvent } from './agent_authentication_required_event'

interface AgentAuthenticationRequiredErrorProps {
    event: AgentAuthenticationRequiredEvent
}

/** Offers the existing account login flow without changing or rerunning the failed conversation. */
export function AgentAuthenticationRequiredError({ event }: AgentAuthenticationRequiredErrorProps) {
    const login = () => {
        void agentAccountService.login(event.accountId)
    }

    return (
        <Box
            role="alert"
            sx={{ border: '1px solid', borderColor: 'error.main', borderRadius: 1, p: 1 }}
        >
            <Stack direction="row" spacing={1} sx={{ alignItems: 'center' }}>
                <Typography color="error.main" sx={{ flex: 1, minWidth: 0 }} variant="body2">
                    {event.content}
                </Typography>
                <Button color="error" onClick={login} size="small" variant="outlined">Log in</Button>
            </Stack>
        </Box>
    )
}
