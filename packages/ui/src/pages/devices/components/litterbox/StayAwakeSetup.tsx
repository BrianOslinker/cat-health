import * as React from 'react';
import { useStayAwake } from '@/hooks/queries/stayAwakeQueries';
import { StayAwakeCard } from '../StayAwakeCard';
import { SetupFold } from './SetupFold';

/** Setting up a box that sleeps, which is done on its own web page. */
export const StayAwakeSetup: React.FC<{ deviceId: number }> = ({
  deviceId,
}) => {
  const { data } = useStayAwake(deviceId);
  return (
    <SetupFold open={data !== undefined && data.state !== 'off'}>
      <StayAwakeCard deviceId={deviceId} />
    </SetupFold>
  );
};
