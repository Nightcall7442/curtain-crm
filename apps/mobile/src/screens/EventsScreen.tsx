import type { ReactElement } from 'react';
import { RefreshControl, ScrollView, StyleSheet } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Card, ErrorState } from '../components/Card';
import { EVENTS_QUERY, EventsBoard } from '../components/EventsBoard';
import { trpc } from '../lib/trpc';
import { colors, spacing } from '../theme';

/**
 * Все ближайшие события — мероприятия и дни рождения на год вперёд.
 *
 * На главной их три, самых близких; остальные открываются отсюда. Запрос
 * тот же, что у главной, поэтому список виден сразу, без загрузки.
 */
export function EventsScreen(): ReactElement {
  const insets = useSafeAreaInsets();
  const events = trpc.events.upcoming.useQuery(EVENTS_QUERY);

  return (
    <ScrollView
      contentContainerStyle={[styles.content, { paddingBottom: spacing.xl + insets.bottom }]}
      refreshControl={
        <RefreshControl
          refreshing={events.isRefetching}
          onRefresh={() => {
            void events.refetch();
          }}
          tintColor={colors.accent}
        />
      }
    >
      {events.data === undefined && events.isError ? (
        <Card>
          <ErrorState />
        </Card>
      ) : (
        <EventsBoard events={events.data ?? []} isLoading={events.isLoading} />
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: {
    padding: spacing.lg,
  },
});
