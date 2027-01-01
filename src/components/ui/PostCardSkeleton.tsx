import React from 'react';

const shimmerBlockClass = 'ui-shimmer-block';

export const PostCardSkeleton: React.FC = () => {
  return (
    <div className="ios-card rounded-[16px] overflow-hidden" aria-hidden="true">
      <div className="px-3 py-2.5 flex items-center gap-2.5">
        <div className={`w-8 h-8 rounded-full shrink-0 ${shimmerBlockClass}`} />
        <div className={`h-3 w-24 rounded-md ${shimmerBlockClass}`} />
      </div>
      <div className={`aspect-[4/5] w-full ${shimmerBlockClass}`} />
      <div className="p-3.5 space-y-2">
        <div className={`h-3 w-4/5 rounded-md ${shimmerBlockClass}`} />
        <div className={`h-3 w-2/3 rounded-md ${shimmerBlockClass}`} />
      </div>
    </div>
  );
};

export const PostRowSkeleton: React.FC = () => {
  return (
    <div className="ios-card rounded-[16px] overflow-hidden max-w-[540px] mx-auto" aria-hidden="true">
      <div className="px-3.5 py-2.5 flex items-center gap-2.5">
        <div className={`w-8 h-8 rounded-full shrink-0 ${shimmerBlockClass}`} />
        <div className={`h-3 w-28 rounded-md ${shimmerBlockClass}`} />
      </div>
      <div className={`aspect-[4/5] w-full ${shimmerBlockClass}`} />
      <div className="p-3.5 space-y-2">
        <div className={`h-3 w-4/5 rounded-md ${shimmerBlockClass}`} />
        <div className={`h-3 w-2/3 rounded-md ${shimmerBlockClass}`} />
      </div>
    </div>
  );
};
