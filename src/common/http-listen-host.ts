/** Chỉ bind loopback khi bật bypass SeekerBot tường minh trong development. */
export function resolveHttpListenHost(
  nodeEnvironment: string | undefined,
  allowUnauthenticatedSeekerBot: boolean,
): string | undefined {
  if (nodeEnvironment === 'development' && allowUnauthenticatedSeekerBot) {
    return 'localhost';
  }

  return undefined;
}
