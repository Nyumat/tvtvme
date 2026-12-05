import { Clock, Film } from "lucide-react";
import { match } from "ts-pattern";
import { Badge } from "@/components/ui/badge";
import { getStatusDisplayText } from "@/utils/movie-helpers";

interface StatusBadgeProps {
  status: string;
  className?: string;
}

export const StatusBadge = ({ status, className }: StatusBadgeProps) => {
  const displayText = getStatusDisplayText(status);

  const icon = match(status)
    .with("In Production", "Post Production", () => (
      <Film className="w-3 h-3 mr-1" />
    ))
    .with("Rumored", "Planned", () => <Clock className="w-3 h-3 mr-1" />)
    .otherwise(() => null);

  return (
    <Badge variant="chrome" className={`flex items-center ${className}`}>
      {icon}
      {displayText}
    </Badge>
  );
};
